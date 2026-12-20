export const tr = (vi, vars) => (vars ? vi.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : vi);
