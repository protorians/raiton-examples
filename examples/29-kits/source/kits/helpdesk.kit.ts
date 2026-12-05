import {defineKit} from "raiton/framework"

/**
 * Kit fonctionnel : `defineKit()` décrit le kit, puis `KitRegistry.register()`
 * le rend disponible au runtime et au manifeste.
 */
export const helpdeskKit = defineKit({
    name: "helpdesk",
    version: "0.1.0",
    description: "Tickets, SLA et base de connaissances",
    requires: ["auth", "notify", "search", "workflow"],
    capabilities: [
        {name: "tickets", default: true},
        {name: "sla", requires: ["tickets"], default: true},
        {name: "knowledge", default: false},
    ],
    resources: [
        {name: "Ticket", kind: "entity"},
        {name: "SlaPolicy", kind: "entity"},
        {name: "EscalationWorkflow", kind: "workflow"},
    ],
    compliance: ["GDPR"],
})
