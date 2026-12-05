import {Body, Controllable, Get, HttpException, HttpStatus, Param, Post, Query} from "raiton/framework"
import {I18nRuntime, type I18nError} from "@raiton/i18n"
import {ensureCatalog} from "../i18n/catalog.ts"

interface TranslateBody {
    key?: string
    locale?: string
    count?: number
    tenantId?: string
}

interface ValidateBody {
    message?: string
}

interface OverrideBody {
    tenantId?: string
    key?: string
    locale?: string
    value?: string
}

interface FormatBody {
    kind?: string
    value?: unknown
    locale?: string
    format?: string
}

interface PublishBody {
    namespace?: string
    locale?: string
    version?: string
    messages?: Array<{key?: string; value?: string}>
}

const FORMAT_KINDS = ["number", "date", "currency"]

/**
 * Module errors carry a stable `code` and an HTTP `status`. Raiton only
 * understands `statusCode`, so translate once here instead of losing the
 * semantic code in a generic 500.
 */
function moduleError(error: unknown): never {
    if (error instanceof Error && "status" in error && "code" in error) {
        const typed = error as I18nError
        throw new HttpException(typed.message, typed.status as HttpStatus, typed.code)
    }
    throw error
}

@Controllable("/i18n")
export class I18nController {
    @Post("/translate")
    async translate(@Body() body: TranslateBody) {
        const kernel = I18nRuntime.require()
        await ensureCatalog(kernel)

        try {
            const result = await kernel.translations.translate(body.key?.trim() || "inbox", {
                locale: body.locale?.trim() || "en",
                namespace: "app",
                tenantId: body.tenantId?.trim() || undefined,
                variables: {count: body.count ?? 3},
            })

            return {
                key: result.key,
                locale: result.locale,
                value: result.value,
                fallbackUsed: result.trace.fallbackUsed,
                chain: result.trace.chain,
                source: result.trace.source,
                missing: result.missing,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Resolves a single key without assuming it exists. `missing: "error"` and
     * `strict: true` are the module defaults, so an unknown key is a 404 rather
     * than a silent echo of the key name.
     *
     * `?count=` feeds the ICU plural variable. Omitting it on a pluralized key
     * is a hard error (`422 I18N_VARIABLE_MISSING`), not a silent `{count}` in
     * the rendered string: strict mode is what makes missing variables visible.
     */
    @Get("/messages/:key")
    async message(
        @Param("key") key: string,
        @Query("locale") locale?: string,
        @Query("tenantId") tenantId?: string,
        @Query("count") count?: string,
    ) {
        const kernel = I18nRuntime.require()
        await ensureCatalog(kernel)

        const name = key?.trim()
        if (!name) {
            throw new HttpException(
                "La clé de message est obligatoire.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "I18N_MESSAGE_INVALID",
            )
        }

        let variables: Record<string, number> | undefined
        if (count !== undefined && count.trim() !== "") {
            const parsed = Number(count)
            if (!Number.isFinite(parsed)) {
                throw new HttpException(
                    "Le paramètre count doit être numérique.",
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "I18N_MESSAGE_INVALID",
                )
            }
            variables = {count: parsed}
        }

        try {
            const result = await kernel.translations.translate(name, {
                locale: locale?.trim() || "fr",
                namespace: "app",
                tenantId: tenantId?.trim() || undefined,
                variables,
            })

            return {
                key: result.key,
                locale: result.locale,
                value: result.value,
                source: result.trace.source,
                fallbackUsed: result.trace.fallbackUsed,
                chain: result.trace.chain,
                missing: result.missing,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Lists registered locales with their fallback chains. The fallback chain
     * is computed by the module and is what `translate()` walks, so exposing it
     * makes support cases diagnosable without reading the configuration.
     */
    @Get("/locales")
    async locales() {
        const kernel = I18nRuntime.require()
        await ensureCatalog(kernel)

        const locales = await kernel.catalog.listLocales()
        const catalogs = await kernel.catalog.listCatalogs()

        return {
            count: locales.length,
            locales: locales.map(locale => ({
                code: locale.code,
                enabled: locale.enabled,
                direction: locale.direction,
                fallback: locale.fallback,
                chain: kernel.catalog.fallbackChain(locale.code),
            })),
            catalogs: catalogs.map(catalog => ({
                namespace: catalog.namespace,
                locale: catalog.locale,
                version: catalog.version,
                status: catalog.status,
                messages: catalog.messageCount,
            })),
        }
    }

    /**
     * Validates an ICU template before it is committed to a catalog. Publishing
     * already rejects malformed templates; validating early gives editors and
     * translation tools the same verdict with a 422 instead of a 500.
     */
    @Post("/validate")
    async validate(@Body() body: ValidateBody) {
        const kernel = I18nRuntime.require()
        const message = body.message?.trim()

        if (!message) {
            throw new HttpException(
                "Le message est obligatoire.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "I18N_MESSAGE_INVALID",
            )
        }

        const analysis = kernel.icu.analyze(message)
        if (!analysis.valid) {
            throw new HttpException(
                analysis.error ?? "Le message ICU est mal formé.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "I18N_MESSAGE_INVALID",
            )
        }

        return {
            valid: analysis.valid,
            variables: analysis.variables,
            formats: analysis.formats,
        }
    }

    /**
     * Declares a tenant-scoped override and renders the same key for that tenant
     * and for the default tenant. The second value proves the override does not
     * leak outside its tenant.
     */
    @Post("/overrides")
    async override(@Body() body: OverrideBody) {
        const kernel = I18nRuntime.require()
        await ensureCatalog(kernel)

        const tenantId = body.tenantId?.trim() || "acme"
        const key = body.key?.trim() || "welcome"
        const locale = body.locale?.trim() || "fr"
        const value = body.value?.trim()

        if (!value) {
            throw new HttpException(
                "La valeur de la surcharge est obligatoire.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "I18N_OVERRIDE_INVALID",
            )
        }

        try {
            const override = await kernel.overrides.declare({
                tenantId,
                namespace: "app",
                key,
                locale,
                value,
                actor: {actorId: "example", tenantId},
            })

            const overridden = await kernel.translations.translate(key, {
                locale,
                namespace: "app",
                tenantId,
            })

            let catalogValue: string | null = null
            try {
                catalogValue = (await kernel.translations.translate(key, {locale, namespace: "app"})).value
            } catch {
                catalogValue = null
            }

            return {
                override: {
                    id: override.id,
                    tenantId: override.tenantId,
                    key: override.key,
                    locale: override.locale,
                    version: override.version,
                },
                tenantValue: overridden.value,
                catalogValue,
                isolated: catalogValue !== null && overridden.value !== catalogValue,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Get("/negotiate")
    async negotiate(
        @Query("acceptLanguage") acceptLanguage?: string,
        @Query("preferred") preferred?: string,
    ) {
        const kernel = I18nRuntime.require()
        return kernel.negotiation.negotiate({
            acceptLanguage: acceptLanguage?.trim() || "en-US,en;q=0.9",
            preferred: preferred?.split(",").map(item => item.trim()).filter(Boolean),
        })
    }

    /**
     * Formats a raw value with the same `Intl` pipeline used to render
     * `{amount, number, …}` inside an ICU message. Exposing it lets a client
     * format standalone values without duplicating locale rules.
     *
     * An unknown kind or an unparsable value is a `422 I18N_MESSAGE_INVALID`,
     * never a silently mis-formatted string.
     */
    @Post("/format")
    async format(@Body() body: FormatBody) {
        const kernel = I18nRuntime.require()

        const kind = body.kind?.trim() || "number"
        if (!FORMAT_KINDS.includes(kind)) {
            throw new HttpException(
                "Type de format inconnu : attendu number, date ou currency.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "I18N_MESSAGE_INVALID",
            )
        }
        if (body.value === undefined || body.value === null) {
            throw new HttpException(
                "La valeur à formater est obligatoire.",
                HttpStatus.UNPROCESSABLE_ENTITY,
                "I18N_MESSAGE_INVALID",
            )
        }

        try {
            const formatted = kernel.translations.format(
                kind as "number" | "date" | "currency",
                body.value,
                body.locale?.trim() || "fr",
                body.format?.trim() || undefined,
            )

            return formatted
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Publishes a versioned catalog. The module owns the conflict rules:
     *
     * - republishing the same version with different messages is a
     *   `409 I18N_CATALOG_CONFLICT` (bump the version instead);
     * - an unsupported locale is a `422 I18N_LOCALE_INVALID`;
     * - an empty message list is a `422 I18N_CATALOG_INVALID`.
     */
    @Post("/publish")
    async publish(@Body() body: PublishBody) {
        const kernel = I18nRuntime.require()
        await ensureCatalog(kernel)

        const messages = (body.messages ?? []).map(message => ({
            key: message?.key?.trim() ?? "",
            value: message?.value ?? "",
        }))

        try {
            const result = await kernel.catalog.publish({
                namespace: body.namespace?.trim() || "app",
                locale: body.locale?.trim() || "fr",
                version: body.version?.trim() || "1.0.0",
                messages,
            })

            return {
                namespace: result.catalog.namespace,
                locale: result.catalog.locale,
                version: result.catalog.version,
                status: result.catalog.status,
                messages: result.messages,
                translations: result.translations,
                created: result.created,
                updated: result.updated,
                warnings: result.warnings.length,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Get("/health")
    async health() {
        return I18nRuntime.require().health()
    }
}
