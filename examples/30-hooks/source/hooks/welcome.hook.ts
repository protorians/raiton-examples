import {
    After,
    Around,
    Before,
    HookFor,
    Inject,
    OnError,
} from "raiton/framework"
import type {ArtifactHookContext} from "raiton/types"
import {HookAuditService} from "../audit/hook-audit.service.ts"
import {WelcomeController} from "../controllers/welcome.controller.ts"

/**
 * Hook d'artefact : il observe `WelcomeController` sans remplacer ses arguments
 * ni son résultat.
 *
 * - `Before` et `After` ne peuvent pas interrompre la méthode ;
 * - `Around` doit appeler `next()` exactement une fois ;
 * - `OnError` observe l'erreur, puis la laisse remonter.
 */
@HookFor(WelcomeController, {priority: 10})
export class WelcomeHook {
    constructor(@Inject(HookAuditService) private readonly audit: HookAuditService) {
    }

    @Before("greet")
    before(ctx: ArtifactHookContext<WelcomeController, "greet">): void {
        this.audit.record("hook:before", ctx.args[0])
    }

    @Around("greet")
    async around(
        _ctx: ArtifactHookContext<WelcomeController, "greet">,
        next: () => Promise<unknown>,
    ): Promise<void> {
        const startedAt = performance.now()
        this.audit.record("hook:around:start")
        try {
            await next()
        } finally {
            this.audit.record("hook:around:end", Math.round(performance.now() - startedAt))
        }
    }

    @After("greet")
    after(
        ctx: ArtifactHookContext<WelcomeController, "greet">,
        result: unknown,
    ): void {
        // `result` est fourni par les versions récentes ; `ctx.result` reste la
        // source canonique de la valeur observée.
        this.audit.record("hook:after", result ?? ctx.result)
    }

    @Before("fail")
    beforeFailure(): void {
        this.audit.record("hook:before:fail")
    }

    @Around("fail")
    async aroundFailure(
        _ctx: ArtifactHookContext<WelcomeController, "fail">,
        next: () => Promise<unknown>,
    ): Promise<void> {
        this.audit.record("hook:around:fail:start")
        try {
            await next()
        } finally {
            this.audit.record("hook:around:fail:end")
        }
    }

    @OnError("fail")
    onError(
        ctx: ArtifactHookContext<WelcomeController, "fail">,
        error: unknown,
    ): void {
        const current = error ?? ctx.error
        const code = (current as {errorCode?: string})?.errorCode ?? "UNKNOWN"
        this.audit.record("hook:error", code)
    }
}
