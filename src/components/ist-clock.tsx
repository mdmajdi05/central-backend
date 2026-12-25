"use client";

import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { formatIST } from "@/lib/utils";

export function IstClock({ initialIso }: { initialIso: string }) {
  const [now, setNow] = useState(initialIso);

  useEffect(() => {
    const id = setInterval(() => {
      setNow(new Date().toISOString());
    }, 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700">
      <Clock className="h-3.5 w-3.5 text-slate-400" />
      <span>{formatIST(now, true)}</span>
    </div>
  );
}
