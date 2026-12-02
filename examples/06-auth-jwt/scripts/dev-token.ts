import {signDemoToken} from "../source/auth/demo-token.ts"

const role = process.argv[2] === "admin" ? "admin" : "member"

const token = signDemoToken({
    sub: `user_${role}`,
    roles: [role],
    scopes: role === "admin" ? ["reports:read"] : [],
})

console.log(token)
