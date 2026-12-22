"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import WakeNotice from "@/components/WakeNotice";
import { ApiError } from "@/lib/api";
import { LangProvider, type Lang } from "@/lib/i18n";

export default function Providers({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            retry: (count, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && count < 2,
          },
        },
      }),
  );
  return (
    <LangProvider lang={lang}>
      <QueryClientProvider client={client}>
        {children}
        <WakeNotice />
      </QueryClientProvider>
    </LangProvider>
  );
}
