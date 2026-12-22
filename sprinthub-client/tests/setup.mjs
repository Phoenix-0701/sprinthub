// lib/i18n.tsx có JSX nên node --test không nạp được; thay bằng bản rút gọn trả tiếng Việt (ngôn ngữ mặc định).
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./i18n" && context.parentURL?.includes("/lib/")) return { url: new URL("./i18n-stub.mjs", import.meta.url).href, shortCircuit: true };
    // Next cho phép bỏ đuôi .ts, node thì không.
    if (/^\.\/[\w-]+$/.test(specifier) && context.parentURL?.includes("/lib/")) return next(`${specifier}.ts`, context);
    return next(specifier, context);
  },
});
