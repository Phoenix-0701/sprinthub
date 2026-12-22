"use client";

import type { ReactNode } from "react";
import { useT } from "@/lib/i18n";
import type { DocSection } from "@/lib/site-docs";
import { sx } from "@/lib/sx";
import { PageBand } from "./Scenery";
import type { NavKey } from "./SiteHeader";
import { Shell } from "./ui";

/** Khung trang tĩnh (trợ giúp, điều khoản, bảo mật): mục lục bên trái, nội dung bên phải. */
export default function DocPage({ title, intro, sections, active, children }: { title: string; intro: string; sections: DocSection[]; active?: NavKey; children?: ReactNode }) {
  const { t } = useT();
  return (
    <Shell active={active}>
      <PageBand>
        <h1 style={sx("margin:0")}>{t(title)}</h1>
        <p style={sx("margin:8px 0 0;max-width:60ch;font-weight:600;text-wrap:pretty")}>{t(intro)}</p>
      </PageBand>
      <main style={sx("max-width:1320px;margin:0 auto;padding:32px clamp(16px,3vw,48px) 56px;display:flex;flex-wrap:wrap;gap:24px 64px;align-items:flex-start")}>
        <nav aria-label={t("Trên trang này")} className="doc-toc" style={sx("flex:0 1 230px")}>
          {sections.map((x) => (
            <a key={x.id} href={`#${x.id}`} style={sx("display:flex;align-items:center;min-height:44px;border-bottom:1px solid #E2E8F0;font-weight:600;text-decoration:none")}>{t(x.title)}</a>
          ))}
        </nav>
        <div style={sx("flex:1 1 320px;min-width:0;max-width:760px")}>
          {sections.map((x) => (
            <section key={x.id} id={x.id} aria-labelledby={`h-${x.id}`} style={sx("margin-bottom:36px")}>
              <h2 id={`h-${x.id}`} style={sx("margin:0 0 8px;font-size:22px;line-height:1.25")}>{t(x.title)}</h2>
              {x.body?.map((p) => <p key={p} style={sx("margin:0 0 10px;max-width:70ch;font-size:16px;line-height:1.6;color:#3A4663;text-wrap:pretty")}>{t(p)}</p>)}
              {x.qa?.map((f) => (
                <details key={f.q} style={sx("border-top:1px solid #E2E8F0;padding:4px 0")}>
                  <summary style={sx("font-size:16px;font-weight:700")}>{t(f.q)}</summary>
                  <p style={sx("margin:2px 0 14px;padding-left:14px;max-width:70ch;font-size:16px;line-height:1.6;color:#3A4663;text-wrap:pretty")}>{t(f.a)}</p>
                </details>
              ))}
            </section>
          ))}
          {children}
        </div>
      </main>
    </Shell>
  );
}
