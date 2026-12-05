import {Body, Controllable, Get, HttpException, HttpStatus, Post} from "raiton/framework"
import {
    ComplianceRuntime,
    type ComplianceError,
    type ComplianceKernel,
    type DsrExportFormat,
    type DsrType,
} from "@raiton/compliance"
import {registerCrmHooks} from "../compliance/crm.hooks.ts"

interface ClassifyBody {
    email?: string
}

interface DsrBody {
    requesterId?: string
    type?: string
    verify?: boolean
    format?: string
}

interface RetentionBody {
    resourceId?: string
    durationDays?: number
    holdReason?: string
}

interface TransferBody {
    toRegion?: string
    purpose?: string
    legalBasis?: string
}

const RESIDENCY_RULES = new WeakSet<object>()

/**
 * Le module porte un `code` stable et un `status` HTTP. Raiton ne lit que
 * `statusCode` : on traduit une seule fois ici pour conserver le code métier
 * au lieu d'un 500 générique.
 */
function moduleError(error: unknown): never {
    if (error instanceof Error && "status" in error && "code" in error) {
        const typed = error as ComplianceError
        throw new HttpException(typed.message, typed.status as HttpStatus, typed.code)
    }
    throw error
}

/**
 * Déclare une fois la règle de résidence `eu` utilisée par les transferts.
 * `us` est explicitement interdit, `ca` autorisé, toute autre destination
 * exige une base légale de transfert.
 */
async function ensureResidencyRule(kernel: ComplianceKernel): Promise<void> {
    if (RESIDENCY_RULES.has(kernel)) return
    RESIDENCY_RULES.add(kernel)
    await kernel.residency.declareRule({
        region: "eu",
        allowedRegions: ["eu", "ca"],
        deniedRegions: ["us"],
    })
}

@Controllable("/compliance")
export class ComplianceController {
    @Post("/classify")
    async classify(@Body() body: ClassifyBody) {
        const kernel = ComplianceRuntime.require()
        registerCrmHooks(kernel)

        const email = body.email?.trim() || "ada@example.com"
        const classification = await kernel.classification.classify({
            module: "crm",
            resource: "customers",
            field: "email",
            level: "pii",
            purpose: "support",
            legalBasis: "consent",
            retentionDays: 365,
        })

        return {
            level: classification.level,
            masking: classification.masking,
            original: email,
            masked: kernel.classification.mask(classification, email),
        }
    }

    /**
     * Cycle DSR complet : ouverture, vérification d'identité puis traitement.
     *
     * `verify: false` saute la vérification : le module refuse alors avec
     * `COMPLIANCE_DSR_IDENTITY_REQUIRED` (403), ce qui prouve que la politique
     * d'identité est appliquée par le kernel, pas par le contrôleur.
     */
    @Post("/dsr")
    async dsr(@Body() body: DsrBody) {
        const kernel = ComplianceRuntime.require()
        registerCrmHooks(kernel)

        const type = (body.type?.trim() || "access") as DsrType
        const format = (body.format?.trim() || undefined) as DsrExportFormat | undefined

        try {
            const request = await kernel.dsr.open({
                type,
                requesterId: body.requesterId?.trim() || "user-1",
                legalBasis: "consent",
                scope: {modules: ["crm"]},
            })

            if (body.verify !== false) {
                await kernel.dsr.verifyIdentity({
                    request: request.id,
                    method: "email",
                    verifiedBy: "dpo",
                })
            }

            const result = await kernel.dsr.process({request: request.id, format})

            return {
                id: request.id,
                type: request.type,
                status: result.request.status,
                complete: result.complete,
                itemCount: result.export?.itemCount ?? 0,
                modules: result.export?.modules ?? [],
                checksum: result.export?.checksum ?? null,
                format: result.export?.format ?? null,
                truncated: result.export?.truncated ?? false,
                exceptions: result.exceptions,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Politique de rétention de bout en bout : déclaration, suivi, exécution,
     * conservation légale puis reprise.
     *
     * Une conservation active ne supprime rien : l'échéance passe au statut
     * `extended` et sa date est repoussée de la période de grâce. Après
     * libération, la même échéance s'exécute normalement.
     */
    @Post("/retention")
    async retention(@Body() body: RetentionBody) {
        const kernel = ComplianceRuntime.require()
        registerCrmHooks(kernel)

        try {
            const policy = await kernel.retention.declare({
                name: "crm-customers",
                module: "crm",
                resource: "customers",
                purpose: "support",
                legalBasis: "consent",
                durationDays: body.durationDays ?? 30,
                action: "delete",
            })

            const resourceId = body.resourceId?.trim() || "ada"
            const first = await kernel.retention.track({
                policy: policy.id,
                resourceType: "customer",
                resourceId,
            })
            const executed = await kernel.retention.execute(first.id)

            const hold = await kernel.retention.placeHold({
                policyId: policy.id,
                resourceType: "customer",
                resourceId: `${resourceId}-hold`,
                reason: body.holdReason?.trim() || "litigation",
                legalBasis: "legal-obligation",
            })
            const held = await kernel.retention.track({
                policy: policy.id,
                resourceType: "customer",
                resourceId: `${resourceId}-hold`,
            })
            const extended = await kernel.retention.execute(held.id)
            const extendedSnapshot = {
                status: extended.status,
                message: extended.message ?? null,
                dueAt: extended.dueAt,
            }

            const released = await kernel.retention.releaseHold(hold.id)
            const resumed = await kernel.retention.execute(held.id)

            return {
                policy: {
                    id: policy.id,
                    name: policy.name,
                    durationDays: policy.durationDays,
                    action: policy.action,
                },
                executed: {
                    status: executed.status,
                    affected: executed.affected ?? 0,
                    hook: executed.hook ?? null,
                },
                extended: extendedSnapshot,
                afterRelease: {
                    status: resumed.status,
                    affected: resumed.affected ?? 0,
                    hook: resumed.hook ?? null,
                },
                hold: {
                    id: hold.id,
                    activeBeforeRelease: hold.active,
                    activeAfterRelease: released.active,
                },
            }
        } catch (error) {
            moduleError(error)
        }
    }

    /**
     * Vérifie et journalise un transfert de données entre régions.
     *
     * - `ca` est autorisé par la règle (`allowed-region`) ;
     * - `us` est refusé (`403 COMPLIANCE_RESIDENCY_TRANSFER_DENIED`) ;
     * - toute autre destination exige un `legalBasis` (`422
     *   COMPLIANCE_RESIDENCY_BASIS_REQUIRED`), sinon le transfert est approuvé
     *   avec la base fournie (`transfer-basis`).
     */
    @Post("/residency/transfer")
    async transfer(@Body() body: TransferBody) {
        const kernel = ComplianceRuntime.require()
        await ensureResidencyRule(kernel)

        try {
            const transfer = await kernel.residency.transfer({
                fromRegion: "eu",
                toRegion: body.toRegion?.trim() || "us",
                purpose: body.purpose?.trim() || "support",
                legalBasis: body.legalBasis?.trim() || undefined,
            })

            return {
                id: transfer.id,
                approved: transfer.approved,
                reason: transfer.reason,
                fromRegion: transfer.fromRegion,
                toRegion: transfer.toRegion,
                legalBasis: transfer.legalBasis ?? null,
                evidenceId: transfer.evidenceId ?? null,
            }
        } catch (error) {
            moduleError(error)
        }
    }

    @Get("/health")
    async health() {
        return ComplianceRuntime.require().health()
    }
}
