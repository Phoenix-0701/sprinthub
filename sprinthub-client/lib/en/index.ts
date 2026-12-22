import { EN_ADMIN } from "./admin";
import { EN_DOCS } from "./docs";
import { EN_PUBLIC } from "./public";
import { EN_STAFF } from "./staff";

/** Bản tiếng Anh, khóa là câu tiếng Việt gốc. Tách theo khu để sửa song song không đụng nhau. */
export const EN: Record<string, string> = { ...EN_DOCS, ...EN_PUBLIC, ...EN_ADMIN, ...EN_STAFF };
