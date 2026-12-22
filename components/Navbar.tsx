"use client";

import Image from "next/image";
import { useRef, useState } from "react";

const links = [
  { href: "#method", label: "The Method" },
  { href: "#about", label: "About" },
];

export default function Navbar() {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);

  return (
    <header className="sticky top-0 z-30 h-16 border-b border-slate-200 bg-white" onKeyDown={(event) => {
      if (event.key === "Escape" && open) {
        setOpen(false);
        menu.current?.focus();
      }
    }}>
      <nav className="mx-auto flex h-full max-w-7xl items-center justify-between gap-2 px-3 sm:px-6 lg:px-8" aria-label="Website">
        <a href="#hero" className="flex min-h-11 items-center gap-2 font-semibold text-[#020b24]" onClick={() => setOpen(false)}>
          <div className="relative h-9 w-9 md:h-10 md:w-10 overflow-hidden rounded-2xl border border-slate-200 bg-[#020b24] shadow-sm">
            <Image
              src="/cc-logo.png"
              alt=""
              fill
              sizes="(min-width: 768px) 40px, 36px"
              className="object-contain p-1.5"
              priority
            />
          </div>
          <span className="text-sm sm:text-base">Cash Control</span>
        </a>
        <div className="flex items-center gap-2 sm:gap-5">
          <div className="hidden items-center gap-5 md:flex">
            {links.map((link) => (
              <a key={link.href} href={link.href} className="py-3 text-sm text-slate-700 hover:text-slate-950">{link.label}</a>
            ))}
          </div>
          <a href="#app" onClick={() => setOpen(false)} className="inline-flex min-h-11 items-center rounded-lg bg-[#020b24] px-3 text-xs font-semibold text-white sm:px-4 sm:text-sm">Open app</a>
          <button
            ref={menu}
            type="button"
            aria-expanded={open}
            aria-controls="mobile-navigation"
            className="min-h-11 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800 md:hidden"
            onClick={() => setOpen((value) => !value)}
          >
            Menu
          </button>
        </div>
      </nav>

      <div id="mobile-navigation" hidden={!open} className="absolute inset-x-0 top-full border-y border-slate-200 bg-white shadow-lg md:hidden">
          <nav aria-label="More website links" className="mx-auto flex max-w-7xl flex-col px-4 py-2 text-sm">
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="flex min-h-11 items-center text-slate-800 hover:text-slate-950"
                onClick={() => setOpen(false)}
              >
                {link.label}
              </a>
            ))}
          </nav>
      </div>
    </header>
  );
}
