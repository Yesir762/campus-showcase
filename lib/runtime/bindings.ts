// The Sites build supplies the original Worker bindings. The Aliyun Next.js
// build replaces this module at compile time with its single-host bindings.
export { env } from "cloudflare:workers";
