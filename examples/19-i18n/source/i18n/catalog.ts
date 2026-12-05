import type {I18nKernel} from "@raiton/i18n"

const seeded = new WeakSet<I18nKernel>()

/**
 * Publishes two versioned catalogs. A real application loads them from files or
 * from the translation CI; everything stays in memory here so the example runs
 * on its own.
 *
 * Note the deliberate asymmetry: `beta` only exists in French. Publishing the
 * English catalog without it proves the configured `en -> fr` fallback chain.
 */
export async function ensureCatalog(kernel: I18nKernel): Promise<void> {
    if (seeded.has(kernel)) return
    seeded.add(kernel)

    await kernel.catalog.publish({
        namespace: "app",
        locale: "fr",
        version: "1.0.0",
        messages: [
            {key: "welcome", value: "Bienvenue"},
            {key: "inbox", value: "Vous avez {count, plural, one {# message} other {# messages}}."},
            {key: "price", value: "Prix : {amount, number, ::currency/EUR}"},
            {key: "beta", value: "Fonctionnalité en avant-première"},
        ],
    })

    await kernel.catalog.publish({
        namespace: "app",
        locale: "en",
        version: "1.0.0",
        messages: [
            {key: "welcome", value: "Welcome"},
            {key: "inbox", value: "You have {count, plural, one {# message} other {# messages}}."},
            {key: "price", value: "Price: {amount, number, ::currency/EUR}"},
        ],
    })
}
