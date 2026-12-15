/* Shared layout recipes (Tailwind). Each keeps its old semantic class first, so typography and
   per-desk overrides in admin.css still apply. admin.css is unlayered and beats Tailwind's
   utilities layer: a layout property set here must not also be set on the base class there.
   Scale: page inset 16/32px, section gap 24/32px, cluster gap 8px (docs: admin-layout-system skill). */

/** The page column inside <main>: centred, max 1440px, one grid column with section gaps. */
export const pageContainer =
  "admin-content mx-auto grid w-full max-w-360 grid-cols-1 gap-6 p-4 pb-10 md:gap-8 md:p-8 md:pb-14";

/** Page title block and its actions: stacked on phones, one row from 768px. */
export const pageHeader = "admin-heading flex flex-col gap-4 [&>div:first-child]:min-w-0 md:flex-row md:items-end md:justify-between md:gap-6";

/** A cluster of buttons: wraps, left-aligned on phones, right-aligned from 768px. */
export const headerActions = "admin-heading-actions flex flex-wrap gap-2 md:shrink-0 md:justify-end";

/** A row of filters and controls above a list: wraps, 8px gap on phones, 12px from 768px. */
export const toolbar = "admin-toolbar flex min-w-0 flex-wrap items-center gap-2 md:gap-3";

/** Button row. Spacing above it comes from the parent's gap, or `mt-4` at the call site in a block parent. */
export const actions = "admin-actions flex flex-wrap items-stretch gap-2 md:items-center";
/** Two-column form below md collapses to one; a `.full` child spans both (admin.css). */
/** A desk's own wrapper drops out of layout, so its sections join the page grid and its gap; their vertical
    margins are cancelled (admin.css). For a plain <div> only: `contents` hides an element's own role. */
export const deskStack = "admin-stack contents";
export const formGrid = "form-grid grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2";
/** One form row: label text, control, hint/error, 8px apart. */
export const formField = "admin-field grid min-w-0 gap-2";
/** Panel title row; per-desk padding/gap overrides in admin.css still win (unlayered). */
export const panelHeader = "admin-panel-header flex items-center justify-between gap-4 p-5";
