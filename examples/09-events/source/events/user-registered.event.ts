import {defineEvent, t} from "raiton/contracts"
import type {EventPayload} from "raiton/types"

/**
 * Contrat publié quand un utilisateur s'inscrit. Le schéma sert à la fois de
 * validation runtime, de type TypeScript et de documentation (manifeste).
 *
 * Le nom est stable et versionné : il ne doit pas être renommé sans migration.
 */
export const UserRegistered = defineEvent({
    name: "examples.user.registered",
    version: 1,
    description: "Un utilisateur vient de s'inscrire sur la plateforme",
    payload: t.object({
        userId: t.string({minLength: 1}),
        email: t.string({format: "email"}),
        name: t.string({minLength: 2, maxLength: 80}),
        plan: t.union([t.literal("free"), t.literal("pro")]),
    }),
    metadata: t.object({
        source: t.optional(t.string({maxLength: 32})),
    }),
    examples: [{
        name: "default",
        payload: {
            userId: "user_1",
            email: "ada@example.com",
            name: "Ada Lovelace",
            plan: "free",
        },
    }],
})

export type UserRegisteredPayload = EventPayload<typeof UserRegistered>

/**
 * Événement dérivé, publié par le subscriber de `UserRegistered`. Il illustre
 * la propagation `correlationId` / `causationId` dans une chaîne de handlers.
 */
export const WelcomeEmailQueued = defineEvent({
    name: "examples.user.welcome-email-queued",
    version: 1,
    description: "L'email de bienvenue a été mis en file",
    payload: t.object({
        userId: t.string({minLength: 1}),
        email: t.string({format: "email"}),
    }),
})

export type WelcomeEmailQueuedPayload = EventPayload<typeof WelcomeEmailQueued>
