import {After, Around, Before, HookFor, Inject, OnError} from "raiton/framework"
import type {ArtifactHookContext} from "raiton/types"
import {HookAuditService} from "../audit/hook-audit.service.ts"
import {WelcomeController} from "../controllers/welcome.controller.ts"

/**
 * Second hook monté sur la même cible que `WelcomeHook`. Il rend les priorités
 * observables :
 *
 * - `Before` et `Around` trient en priorité croissante (le plus petit nombre
 *   d'abord) ; le premier `Around` est donc le plus externe ;
 * - `After` trie en priorité décroissante (le plus grand nombre d'abord) ;
 * - `OnError` trie comme `Before` ;
 * - la priorité d'une phase (`{priority}`) l'emporte sur `@HookFor({priority})` ;
 * - une seule méthode par phase et par méthode cible : une seconde déclaration
 *   remplace la première (`HookFor` déduplique sur ces trois clés).
 *
 * Le `@Before("silent")` vise une méthode absente de `@Hookable({include})` :
 * la déclaration est ignorée sans diagnostic.
 */
@HookFor(WelcomeController)
export class PriorityHook {
    constructor(@Inject(HookAuditService) private readonly audit: HookAuditService) {
    }

    @Before("greet", {priority: 20})
    lateBefore(): void {
        this.audit.record("hook:priority:before:late")
    }

    @Around("greet", {priority: -20})
    async outerAround(
        _ctx: ArtifactHookContext<WelcomeController, "greet">,
        next: () => Promise<unknown>,
    ): Promise<void> {
        this.audit.record("hook:priority:around:outer:start")
        try {
            await next()
        } finally {
            this.audit.record("hook:priority:around:outer:end")
        }
    }

    @After("greet", {priority: -20})
    lateAfter(): void {
        this.audit.record("hook:priority:after:late")
    }

    @OnError("fail", {priority: -20})
    earlyError(): void {
        this.audit.record("hook:priority:error:early")
    }

    @Before("silent")
    notIncluded(): void {
        this.audit.record("hook:priority:silent")
    }
}
