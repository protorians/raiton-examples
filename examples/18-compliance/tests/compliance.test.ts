import "reflect-metadata"
import {afterEach, describe, expect, it} from "bun:test"
import {Application, compileController} from "raiton/core"
import {
    ComplianceRuntime,
    MemoryComplianceAdapter,
    createComplianceKernel,
} from "@raiton/compliance"
import {ComplianceController} from "../source/controllers/compliance.controller.ts"

class MockReply {
    statusCode = 200
    headers = new Headers()
    body: any

    status(code: number) {
        this.statusCode = code
        return this
    }

    header(name: string, value: string) {
        this.headers.set(name, value)
        return this
    }

    send(body: any) {
        this.body = body
        return this
    }
}

function createApp() {
    ComplianceRuntime.reset()
    const kernel = createComplianceKernel({mode: "single"}, {
        adapter: new MemoryComplianceAdapter(),
    })
    ComplianceRuntime.use(kernel)

    const app = new Application({prefix: "/api"})
    compileController(ComplianceController, app)
    return app
}

async function request(app: Application, method: string, url: string, body?: unknown) {
    const reply = new MockReply()
    const headers = new Headers()
    if (body !== undefined) headers.set("content-type", "application/json")
    await app.handle({method, url, headers, body}, reply as any)
    return reply
}

afterEach(() => {
    ComplianceRuntime.reset()
})

describe("18 — module @raiton/compliance", () => {
    describe("classification PII", () => {
        it("classifie une donnée PII et applique le masque email exact", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/compliance/classify", {email: "ada@example.com"})

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toEqual({
                level: "pii",
                masking: "email",
                original: "ada@example.com",
                masked: "a***@example.com",
            })
        })

        it("retombe sur le sujet de démonstration quand l'email est vide ou espacé", async () => {
            const app = createApp()
            const empty = await request(app, "POST", "/api/compliance/classify", {email: "   "})
            const missing = await request(app, "POST", "/api/compliance/classify", {})

            expect(empty.statusCode).toBe(200)
            expect(empty.body.original).toBe("ada@example.com")
            expect(empty.body.masked).toBe("a***@example.com")
            expect(missing.body.original).toBe("ada@example.com")
        })
    })

    describe("DSR", () => {
        it("traite une demande d'accès avec preuve, export et enveloppe exacte", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/compliance/dsr", {requesterId: "ada"})

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toMatchObject({
                type: "access",
                status: "completed",
                complete: true,
                itemCount: 2,
                modules: ["crm"],
                format: "json",
                truncated: false,
                exceptions: [],
            })
            expect(reply.body.id).toBeString()
            expect(reply.body.checksum).toMatch(/^sha256:[0-9a-f]{64}$/)
        })

        it("refuse le traitement sans vérification d'identité (403)", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/compliance/dsr", {
                requesterId: "ada",
                verify: false,
            })

            expect(reply.statusCode).toBe(403)
            expect(reply.body.error).toBe(true)
            expect(reply.body.code).toBe("COMPLIANCE_DSR_IDENTITY_REQUIRED")
            expect(reply.body.statusCode).toBe(403)
        })

        it("exporte au format csv avec un checksum et deux éléments", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/compliance/dsr", {
                requesterId: "ada",
                format: "csv",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.format).toBe("csv")
            expect(reply.body.itemCount).toBe(2)
            expect(reply.body.checksum).toMatch(/^sha256:[0-9a-f]{64}$/)
        })

        it("exécute une demande d'effacement sans export", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/compliance/dsr", {
                requesterId: "ada",
                type: "erasure",
            })

            expect(reply.statusCode).toBe(200)
            expect(reply.body.type).toBe("erasure")
            expect(reply.body.status).toBe("completed")
            expect(reply.body.complete).toBe(true)
            expect(reply.body.itemCount).toBe(0)
            expect(reply.body.modules).toEqual([])
            expect(reply.body.checksum).toBeNull()
            expect(reply.body.format).toBeNull()
        })

        it("rejette un type de demande inconnu avec 422", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/compliance/dsr", {
                type: "rectification",
            })

            expect(reply.statusCode).toBe(422)
            expect(reply.body.code).toBe("COMPLIANCE_DSR_TYPE_INVALID")
        })
    })

    describe("rétention", () => {
        it("exécute, prolonge sous conservation légale puis reprend après libération", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/compliance/retention", {resourceId: "ada"})

            expect(reply.statusCode).toBe(200)
            expect(reply.body.policy).toMatchObject({
                name: "crm-customers",
                durationDays: 30,
                action: "delete",
            })
            expect(reply.body.executed).toEqual({status: "executed", affected: 1, hook: "crm"})
            expect(reply.body.extended.status).toBe("extended")
            expect(reply.body.extended.message).toBe("Conservation prolongée : litigation")
            expect(new Date(reply.body.extended.dueAt).toISOString()).toBe(reply.body.extended.dueAt)
            expect(reply.body.afterRelease).toEqual({status: "executed", affected: 1, hook: "crm"})
            expect(reply.body.hold.activeBeforeRelease).toBe(true)
            expect(reply.body.hold.activeAfterRelease).toBe(false)
        })

        it("refuse une durée hors bornes avec 422", async () => {
            const app = createApp()
            const zero = await request(app, "POST", "/api/compliance/retention", {durationDays: 0})
            const tooLong = await request(app, "POST", "/api/compliance/retention", {durationDays: 3651})

            expect(zero.statusCode).toBe(422)
            expect(zero.body.code).toBe("COMPLIANCE_RETENTION_DURATION_INVALID")
            expect(tooLong.statusCode).toBe(422)
            expect(tooLong.body.code).toBe("COMPLIANCE_RETENTION_DURATION_INVALID")
        })
    })

    describe("résidence des données", () => {
        it("approuve une destination autorisée par la règle", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/compliance/residency/transfer", {toRegion: "ca"})

            expect(reply.statusCode).toBe(200)
            expect(reply.body).toMatchObject({
                approved: true,
                reason: "allowed-region",
                fromRegion: "eu",
                toRegion: "ca",
            })
            expect(reply.body.evidenceId).toBeString()
        })

        it("refuse une destination explicitement interdite (403)", async () => {
            const app = createApp()
            const reply = await request(app, "POST", "/api/compliance/residency/transfer", {toRegion: "us"})

            expect(reply.statusCode).toBe(403)
            expect(reply.body.code).toBe("COMPLIANCE_RESIDENCY_TRANSFER_DENIED")
        })

        it("exige une base légale hors règle, puis approuve avec transfer-basis", async () => {
            const app = createApp()
            const denied = await request(app, "POST", "/api/compliance/residency/transfer", {toRegion: "br"})

            expect(denied.statusCode).toBe(422)
            expect(denied.body.code).toBe("COMPLIANCE_RESIDENCY_BASIS_REQUIRED")

            const approved = await request(app, "POST", "/api/compliance/residency/transfer", {
                toRegion: "br",
                legalBasis: "scc",
            })

            expect(approved.statusCode).toBe(200)
            expect(approved.body).toMatchObject({
                approved: true,
                reason: "transfer-basis",
                legalBasis: "scc",
                toRegion: "br",
            })
        })
    })

    describe("santé", () => {
        it("expose l'adaptateur et toutes les capacités implémentées", async () => {
            const app = createApp()
            const reply = await request(app, "GET", "/api/compliance/health")

            expect(reply.statusCode).toBe(200)
            expect(reply.body.adapter).toBe("memory")
            expect(reply.body.capabilities).toEqual([
                "foundation",
                "data-classification",
                "retention",
                "dsr",
                "policies",
                "evidence",
                "reports",
                "frameworks",
                "data-residency",
            ])
        })
    })
})
