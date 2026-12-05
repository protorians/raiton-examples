import {LifetimeEnum} from "@protorians/core"
import {Injectable} from "raiton/framework"

/**
 * `TRANSIENT` means the container builds a brand-new instance every time the
 * token is resolved. Injecting it into a singleton would freeze a single
 * instance for the lifetime of the application, so this example resolves it
 * explicitly, once per request, in `DiagnosticsController`.
 */
@Injectable(LifetimeEnum.TRANSIENT)
export class RequestStampService {
    readonly id = crypto.randomUUID()
    readonly createdAt = new Date().toISOString()
}
