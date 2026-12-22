export default function Hero() {
  return (
    <section id="hero" className="scroll-mt-24 bg-[#020b24] text-slate-50">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8 lg:py-20">
        <h1 className="max-w-3xl text-balance text-4xl font-bold tracking-tight sm:text-5xl lg:text-6xl">
          Know what you can spend before payday.
        </h1>
        <p className="mt-5 max-w-xl text-base leading-7 text-slate-200 md:text-lg">
          Budget for college life with irregular income. Track what comes in, set aside money for bills, and review where it went.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-3">
          <a
            href="#app"
            className="inline-flex items-center justify-center rounded-full bg-white px-6 py-3 text-sm font-semibold text-[#020b24] shadow-sm transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#020b24]"
          >
            Open Cash Control
          </a>
          <a
            href="#method"
            className="inline-flex items-center justify-center rounded-full border border-slate-400/70 px-6 py-3 text-sm font-semibold text-white transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#020b24]"
          >
            See how it works
          </a>
        </div>
        <p className="mt-4 text-xs text-slate-400">
          Your records stay in this browser on this device.
        </p>
      </div>
    </section>
  );
}
