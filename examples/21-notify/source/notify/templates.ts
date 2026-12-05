import type {NotifyKernel} from "@raiton/notify"

const seeded = new WeakSet<NotifyKernel>()

/**
 * Creates a versioned transactional template. Rendering and variable
 * validation are delegated to @raiton/notify, never reimplemented in the
 * controller. `strict` (the default) turns a missing variable into a 422
 * instead of shipping `{{name}}` to a recipient.
 */
export async function ensureTemplate(kernel: NotifyKernel): Promise<void> {
    if (seeded.has(kernel)) return
    seeded.add(kernel)

    await kernel.templates.create({
        name: "welcome",
        category: "transactional",
        channels: ["email", "in-app"],
        subject: "Bienvenue {{name}}",
        body: "Bonjour {{name}}, votre compte est prêt. À bientôt !",
    })
}
