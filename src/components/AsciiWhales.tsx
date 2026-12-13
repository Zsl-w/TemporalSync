const LEFT_WHALE = `        .
       ":"
     ___:____     |"\\/"|
   ,'        \`.    \\  /
   |  O        \\___/  |
 ~^~^~^~^~^~^~^~^~^~^~^~`;

const RIGHT_WHALE = `         .
        ":"
 |\\/"|    ____:___
  \\  /   ,'        \`.
  |  \\___/        O  |
 ~^~^~^~^~^~^~^~^~^~^~^~`;

export const AsciiWhales = () => (
  <div
    aria-hidden="true"
    className="pointer-events-none fixed inset-0 z-0 hidden overflow-hidden select-none xl:block"
  >
    <div className="animate-whale-left absolute left-3 top-[22%] text-[var(--ts-accent)]/20">
      <pre className="font-mono text-[10px] leading-[1.25] tracking-tight">{LEFT_WHALE}</pre>
      <span className="ml-8 mt-4 block size-1 rounded-full bg-current opacity-50" />
      <span className="ml-20 mt-6 block size-1.5 rounded-full bg-current opacity-35" />
    </div>

    <div className="animate-whale-right absolute right-3 top-[54%] text-[var(--ts-accent)]/20">
      <pre className="font-mono text-[10px] leading-[1.25] tracking-tight">{RIGHT_WHALE}</pre>
      <span className="ml-24 mt-4 block size-1 rounded-full bg-current opacity-50" />
      <span className="ml-10 mt-5 block size-1.5 rounded-full bg-current opacity-35" />
    </div>
  </div>
);
