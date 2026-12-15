/* Shared layout recipes (Tailwind). Each keeps its old semantic class first, so typography and
   per-desk overrides in admin.css still apply. admin.css is unlayered and beats Tailwind's
   utilities layer: a layout property set here must not also be set on the base class there.
   Scale: page inset 16/32px, section gap 24/32px, cluster gap 8px (docs: admin-layout-system skill). */

/** The page column inside <main>: centred, max 1440px, one grid column with section gaps. */
export const pageContainer =
  "admin-content mx-auto grid w-full max-w-360 grid-cols-1 gap-6 p-4 pb-10 md:gap-8 md:p-8 md:pb-14";

/** Page title block and its actions: stacked on phones, one row from 768px. */
export const pageHeader = "admin-heading flex flex-col gap-4 *:min-w-0 md:flex-row md:items-end md:justify-between md:gap-6";

/** A cluster of buttons: wraps, left-aligned on phones, right-aligned from 768px. */
export const headerActions = "admin-heading-actions flex flex-wrap gap-2 md:justify-end";
