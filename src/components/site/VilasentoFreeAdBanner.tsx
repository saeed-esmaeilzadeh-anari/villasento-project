/**
 * بنر «قابلیت ثبت آگهی رایگان» — ویلاسنتو
 * -------------------------------------------------------------
 * کامپوننت کاملاً مستقل (بدون وابستگی خارجی).
 * فونت Vazirmatn از روی globals.css سایت بارگذاری می‌شود.
 * پالت بنر با سیستم طراحی پریمیوم سایت هم‌خوان است:
 *   پس‌زمینه: سبز جنگلی عمیق (varTokens --forest / --forest-deep)
 *   تأکیدها: طلایی مات (--gold-bright) و دکمه طلایی
 *
 *   import VilasentoFreeAdBanner from "@/components/site/VilasentoFreeAdBanner";
 *   <VilasentoFreeAdBanner />                    // لینک پیش‌فرض: /new-listing
 */

import { Link } from "@/lib/router";

const CSS = `
.vsfb{position:relative;overflow:hidden;border-radius:24px;font-family:'Vazirmatn',sans-serif;direction:rtl;color:#fff;
  background:
    radial-gradient(920px 540px at 6% 118%, rgba(46,124,80,.40), transparent 62%),
    radial-gradient(760px 460px at 42% -34%, rgba(255,255,255,.11), transparent 60%),
    radial-gradient(560px 560px at 97% 16%, rgba(9,44,24,.92), transparent 66%),
    linear-gradient(115deg, color-mix(in oklab, var(--user-primary) 72%, #05140f) 0%, color-mix(in oklab, var(--user-primary) 58%, #05140f) 46%, color-mix(in oklab, var(--user-primary) 38%, #05140f) 100%);}
.vsfb-dots{position:absolute;inset:0;z-index:1;
  background-image:radial-gradient(rgba(255,255,255,.15) 1.4px,transparent 1.4px);background-size:27px 27px;
  -webkit-mask-image:linear-gradient(to left,transparent 58%,#000 94%);
          mask-image:linear-gradient(to left,transparent 58%,#000 94%);}
.vsfb-inner{position:relative;z-index:2;display:flex;align-items:center;gap:44px;padding:40px 78px;min-height:480px;}
.vsfb-content{flex:1.12;}
.vsfb-badge{display:inline-flex;align-items:center;gap:10px;background:rgba(255,255,255,.13);
  border:1px solid rgba(255,255,255,.35);padding:9px 18px;border-radius:999px;font-size:16px;font-weight:500;}
.vsfb h2{margin:20px 0 0;font-size:58px;line-height:1.28;font-weight:900;color:#fff;}
.vsfb .hl{color:#ffc94d;}
.vsfb-sub{margin:14px 0 0;font-size:21px;font-weight:400;line-height:1.85;color:rgba(255,255,255,.88);max-width:640px;}
.vsfb-features{margin-top:20px;display:flex;align-items:center;gap:26px;flex-wrap:wrap;}
.vsfb-feat{display:flex;align-items:center;gap:9px;font-size:15.5px;font-weight:500;white-space:nowrap;}
.vsfb-tick{width:24px;height:24px;border-radius:50%;background:rgba(255,255,255,.15);
  border:1.5px solid rgba(255,255,255,.5);display:grid;place-items:center;flex:0 0 auto;}
.vsfb-cta-row{margin-top:28px;display:flex;align-items:center;gap:20px;}
.vsfb-cta{display:inline-flex;align-items:center;gap:12px;cursor:pointer;text-decoration:none;
  background:linear-gradient(180deg,#ffcd4f,#f2a51f);color:#1c2a12;font-family:inherit;
  font-size:20px;font-weight:700;padding:16px 34px;border:none;border-radius:16px;
  box-shadow:0 14px 30px -10px rgba(0,0,0,.5),inset 0 1.5px 0 rgba(255,255,255,.55);transition:transform .2s ease;}
.vsfb-cta:hover{transform:translateY(-2px);}
.vsfb-note{font-size:15px;font-weight:400;color:rgba(255,255,255,.75);}
.vsfb-art{flex:.88;position:relative;max-width:520px;min-height:430px;}
.vsfb-art > svg.vsfb-scene{position:absolute;left:0;top:50%;transform:translateY(-50%);width:100%;height:auto;}
.vsfb-free-wrap{position:absolute;left:57%;top:13%;transform:rotate(-10deg);}
.vsfb-free-ring{position:absolute;inset:-13px;border:2px dashed rgba(255,255,255,.55);border-radius:50%;}
.vsfb-free-badge{position:relative;width:124px;height:124px;border-radius:50%;background:#fff;
  display:flex;flex-direction:column;align-items:center;justify-content:center;
  box-shadow:0 18px 38px -12px rgba(0,0,0,.45);}
.vsfb-free-badge .pct{font-size:33px;font-weight:900;color:#0f3d21;line-height:1.15;}
.vsfb-free-badge .lbl{font-size:18px;font-weight:700;color:#14532d;}
.vsfb-sp{position:absolute;}
@media (max-width:1024px){
  .vsfb-inner{flex-direction:column-reverse;align-items:center;padding:36px 24px;gap:10px;text-align:center;}
  .vsfb h2{font-size:36px;}
  .vsfb-sub{font-size:17px;}
  .vsfb-features{justify-content:center;}
  .vsfb-cta-row{justify-content:center;}
  .vsfb-art{display:none;}
}
@media (prefers-reduced-motion: reduce){
  .vsfb-cta, .vsfb-art > svg{transition:none !important;}
  .vsfb-cta:hover{transform:none;}
}
`;

function Tick() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="m5 12.5 4.5 4.5L19 7" />
    </svg>
  );
}

function Sparkle({ style, size = 20, opacity = 0.8 }: { style?: React.CSSProperties; size?: number; opacity?: number }) {
  return (
    <svg className="vsfb-sp" style={style} width={size} height={size} viewBox="0 0 24 24" fill={`rgba(255,255,255,${opacity})`}>
      <path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z" />
    </svg>
  );
}

export default function VilasentoFreeAdBanner({ ctaHref = "/new-listing" }: { ctaHref?: string }) {
  return (
    <section className="vsfb" dir="rtl" aria-label="ثبت آگهی رایگان در ویلاسنتو">
      <style>{CSS}</style>
      <div className="vsfb-dots" />

      <div className="vsfb-inner">
        <div className="vsfb-content">
          <span className="vsfb-badge">
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#ffc94d" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 11.5 12 4l9 7.5" />
              <path d="M5.5 10.5V20h13v-9.5" />
            </svg>
            فرصتی ویژه برای مالکان ویلا
          </span>

          <h2>
            قابلیت ثبت آگهی <span className="hl">رایگان</span>
          </h2>

          <p className="vsfb-sub">
            ویلای خود را در ویلاسنتو معرفی کنید و مسافران بیشتری جذب کنید؛ سریع، آسان و بدون هزینه.
          </p>

          <div className="vsfb-features">
            <span className="vsfb-feat"><span className="vsfb-tick"><Tick /></span>بدون هزینه</span>
            <span className="vsfb-feat"><span className="vsfb-tick"><Tick /></span>ثبت در چند دقیقه</span>
            <span className="vsfb-feat"><span className="vsfb-tick"><Tick /></span>انتشار پس از تأیید کارشناسان</span>
          </div>

          <div className="vsfb-cta-row">
            <Link className="vsfb-cta" to={ctaHref}>
              ثبت آگهی رایگان
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#1c2a12" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19 12H5" />
                <path d="m11 18-6-6 6-6" />
              </svg>
            </Link>
            <span className="vsfb-note">در کمتر از ۵ دقیقه</span>
          </div>
        </div>

        <div className="vsfb-art" aria-hidden="true">
          <svg className="vsfb-scene" viewBox="0 0 520 430" fill="none">
            {/* هاله و خورشید */}
            <circle cx="78" cy="84" r="58" stroke="rgba(255,255,255,.20)" strokeWidth="2" />
            <circle cx="78" cy="84" r="36" fill="#ffc94d" opacity=".95" />

            {/* نخل */}
            <path d="M382 320 C 388 258 402 232 418 210" stroke="rgba(255,255,255,.9)" strokeWidth="5" strokeLinecap="round" />
            <path d="M418 210 C 400 190 372 186 352 196" stroke="rgba(255,255,255,.9)" strokeWidth="5" strokeLinecap="round" />
            <path d="M418 210 C 414 178 396 162 376 158" stroke="rgba(255,255,255,.9)" strokeWidth="5" strokeLinecap="round" />
            <path d="M418 210 C 438 184 468 180 488 192" stroke="rgba(255,255,255,.9)" strokeWidth="5" strokeLinecap="round" />
            <path d="M418 210 C 434 158 460 150 478 156" stroke="rgba(255,255,255,.9)" strokeWidth="5" strokeLinecap="round" />
            <path d="M418 210 C 404 240 388 252 366 256" stroke="rgba(255,255,255,.85)" strokeWidth="4.5" strokeLinecap="round" />
            <path d="M418 210 C 444 170 470 166 486 170" stroke="rgba(255,255,255,.85)" strokeWidth="4.5" strokeLinecap="round" />
            <circle cx="414" cy="216" r="5" fill="rgba(255,255,255,.85)" />
            <circle cx="425" cy="219" r="5" fill="rgba(255,255,255,.85)" />

            {/* زمین */}
            <path d="M28 340 H 492" stroke="rgba(255,255,255,.65)" strokeWidth="4" strokeLinecap="round" />
            <ellipse cx="225" cy="344" rx="150" ry="9" fill="rgba(0,0,0,.18)" />

            {/* ویلا */}
            <rect x="130" y="210" width="190" height="124" rx="12" fill="rgba(255,255,255,.10)" stroke="#ffffff" strokeWidth="5" />
            <path d="M112 212 L225 138 L338 212 Z" fill="rgba(255,255,255,.10)" stroke="#ffffff" strokeWidth="5" strokeLinejoin="round" />
            <rect x="268" y="156" width="22" height="34" rx="5" fill="rgba(255,255,255,.14)" stroke="#ffffff" strokeWidth="4" />
            <path d="M205 334 V292 A20 20 0 0 1 245 292 V334 Z" fill="#ffc94d" stroke="#ffffff" strokeWidth="4" strokeLinejoin="round" />
            <rect x="152" y="246" width="34" height="34" rx="8" fill="#ffc94d" stroke="#ffffff" strokeWidth="4" />
            <rect x="264" y="246" width="34" height="34" rx="8" fill="#ffc94d" stroke="#ffffff" strokeWidth="4" />

            {/* درختچه‌ها */}
            <circle cx="104" cy="332" r="16" fill="rgba(255,255,255,.30)" />
            <circle cx="124" cy="336" r="11" fill="rgba(255,255,255,.26)" />
            <circle cx="350" cy="334" r="13" fill="rgba(255,255,255,.28)" />
            <circle cx="368" cy="338" r="9" fill="rgba(255,255,255,.24)" />

            {/* استخر */}
            <rect x="380" y="352" width="120" height="32" rx="16" fill="rgba(255,255,255,.14)" stroke="rgba(255,255,255,.8)" strokeWidth="3.5" />
            <path d="M398 368 q8 -7 16 0 t16 0 t16 0 t16 0" stroke="rgba(255,255,255,.85)" strokeWidth="2.5" fill="none" strokeLinecap="round" />

            {/* نقطه‌های تزئینی */}
            <circle cx="40" cy="150" r="2.6" fill="rgba(255,255,255,.5)" />
            <circle cx="502" cy="120" r="2.6" fill="rgba(255,255,255,.45)" />
            <circle cx="60" cy="262" r="2.2" fill="rgba(255,255,255,.4)" />
            <circle cx="352" cy="96" r="2.4" fill="rgba(255,255,255,.5)" />
          </svg>

          <div className="vsfb-free-wrap">
            <div className="vsfb-free-ring" />
            <div className="vsfb-free-badge">
              <span className="pct">۱۰۰٪</span>
              <span className="lbl">رایگان</span>
            </div>
          </div>

          <Sparkle style={{ left: "91%", top: "6%" }} size={22} opacity={0.85} />
          <Sparkle style={{ left: "4%", top: "43%" }} size={16} opacity={0.5} />
          <Sparkle style={{ left: "90%", top: "93%" }} size={14} opacity={0.55} />
        </div>
      </div>
    </section>
  );
}
