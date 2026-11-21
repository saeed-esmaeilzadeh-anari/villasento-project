"use client";

import { useState } from "react";
import { RegionCombobox, type RegionOption } from "@/components/site/RegionCombobox";
import { StayRangePicker } from "@/components/site/StayRangePicker";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { faNum } from "@/lib/fa";
import { cn } from "@/lib/utils";
import { Search, Users, Minus, Plus } from "lucide-react";

/**
 * Stay search bar (destination | check-in/check-out | guests | search).
 * URL-first: every committed change is written straight into the shareable
 * hash query by the parent (StaysView) — this component only renders state.
 */
export function StaysSearchBar({
  regionName,
  checkIn,
  checkOut,
  guests,
  onPatch,
  className,
}: {
  regionName: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  onPatch: (p: { region?: string | null; regionName?: string | null; checkIn?: string; checkOut?: string; guests?: number }) => void;
  className?: string;
}) {
  const [guestDraft, setGuestDraft] = useState(guests);
  const [guestOpen, setGuestOpen] = useState(false);

  // re-sync the stepper draft when the committed value changes externally (URL nav)
  // (render-time adjustment — the React-approved alternative to setState-in-effect)
  const [prevGuests, setPrevGuests] = useState(guests);
  if (prevGuests !== guests) {
    setPrevGuests(guests);
    setGuestDraft(guests);
  }

  return (
    <div
      className={cn(
        "rounded-2xl border bg-card shadow-sm",
        className
      )}
      role="search"
      aria-label="جستجوی اقامتگاه"
    >
      <div className="grid grid-cols-2 gap-2 p-2.5 md:grid-cols-[1.2fr_1.6fr_1fr_auto] md:items-stretch">
        {/* destination */}
        <div>
          <RegionCombobox
            value={regionName ? { id: "", name: regionName, nameEn: "", typeLabel: "", path: "", lat: null, lng: null, geoStatus: "VERIFIED" } : null}
            onChange={(r: RegionOption | null) => onPatch({ region: r?.nameEn || null, regionName: r?.name ?? null })}
            placeholder="مقصد (جاده سنتو، رضویه…)"
            triggerSize="sm"
          />
        </div>

        {/* dates */}
        <StayRangePicker
          checkIn={checkIn}
          checkOut={checkOut}
          onChange={(ci, co) => onPatch({ checkIn: ci, checkOut: co })}
        />

        {/* guests */}
        <Popover open={guestOpen} onOpenChange={(v) => { setGuestOpen(v); if (!v) { setGuestDraft(guests); } }}>
          <PopoverTrigger asChild>
            <Button type="button" variant="outline" className="h-11 justify-between px-3 w-full font-normal">
              <span className="flex items-center gap-2 text-[13px]">
                <Users className="h-4 w-4 text-muted-foreground" />
                {guests > 0 ? `${faNum(guests)} مهمان` : "مهمان‌ها"}
              </span>
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-64 p-3" align="start" dir="rtl">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-bold">تعداد مهمان‌ها</div>
                <div className="text-[11px] text-muted-foreground mt-0.5">ظرفیت اقامتگاه باید برابر یا بیشتر باشد</div>
              </div>
              <div className="flex items-center gap-1.5">
                <Button type="button" variant="outline" size="icon" className="h-8 w-8 rounded-full"
                  aria-label="کاهش مهمان"
                  disabled={guestDraft <= 0}
                  onClick={() => setGuestDraft((g) => Math.max(0, g - 1))}>
                  <Minus className="h-4 w-4" />
                </Button>
                <span className="w-6 text-center text-sm font-black tabular-nums">{faNum(guestDraft)}</span>
                <Button type="button" variant="outline" size="icon" className="h-8 w-8 rounded-full"
                  aria-label="افزایش مهمان"
                  disabled={guestDraft >= 30}
                  onClick={() => setGuestDraft((g) => Math.min(30, g + 1))}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <Button size="sm" className="w-full mt-3 font-bold"
              onClick={() => { setGuestOpen(false); onPatch({ guests: guestDraft }); }}>
              اعمال
            </Button>
          </PopoverContent>
        </Popover>

        {/* search */}
        <Button
          type="button"
          size="lg"
          className="h-11 font-black gap-2 col-span-2 md:col-span-1"
          aria-label="جستجو"
          onClick={() => {
            // state is already committed to the URL by the individual controls;
            // the button closes any open popover and signals a fresh search (scroll to top)
            setGuestOpen(false);
            window.scrollTo({ top: 0, behavior: "smooth" });
          }}
        >
          <Search className="h-4 w-4" /> جستجو
        </Button>
      </div>
    </div>
  );
}
