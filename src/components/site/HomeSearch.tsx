"use client";

import { useState } from "react";
import { SearchBox } from "@/components/site/SearchBox";
import { StaySearchHeader, type StayPlaceMeta } from "@/components/site/StaySearchHeader";
import { parseStayUrl, stayUrlFromState } from "@/lib/stayUrl";
import { cn } from "@/lib/utils";

/** جست‌وجوی صفحه اصلی: اجاره روزانه (پیش‌فرض) و خرید/رهن */
export function HomeSearch() {
  const [tab, setTab] = useState<"stay" | "property">("stay");
  const [place, setPlace] = useState<(StayPlaceMeta & { nameEn: string }) | null>(null);
  const [dates, setDates] = useState({ checkIn: "", checkOut: "" });
  const [guests, setGuests] = useState({ adults: 0, children: 0 });

  const search = () => {
    const query = stayUrlFromState({ ...parseStayUrl(new URLSearchParams()), ...dates, ...guests });
    window.location.assign(`/stay${place ? `/${encodeURIComponent(place.nameEn)}` : ""}${query}`);
  };

  return (
    <div>
      <div role="tablist" aria-label="نوع جست‌وجو" className="mb-2 inline-flex gap-1 rounded-full border bg-card p-1 shadow-sm">
        {([["stay", "اجاره روزانه"], ["property", "خرید و رهن"]] as const).map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={cn("min-h-11 rounded-full px-5 text-sm font-bold", tab === key ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}>
            {label}
          </button>
        ))}
      </div>
      {tab === "stay"
        ? <StaySearchHeader place={place} onPlace={setPlace} dates={dates} onDates={setDates} guests={guests} onGuests={setGuests} onSearch={search} />
        : <SearchBox />}
    </div>
  );
}
