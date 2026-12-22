// Test đổi ngôn ngữ bằng globalThis.__lang (mặc định vi).
export const currentLang = () => globalThis.__lang ?? "vi";
export const tr =(vi, vars) => (vars ? vi.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : vi);
