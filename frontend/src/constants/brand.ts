/**
 * Single source of truth for the product name (UI-041). Used by the login page,
 * top bar, landing screen and the browser tab title (main.tsx).
 * index.html carries the same text as DOCUMENT_TITLE (it shows before JavaScript
 * loads), so change both together. Changing it here updates every screen.
 */
export const PRODUCT_NAME = "Clinical Trial Site Selection";
export const PRODUCT_TAGLINE = "Clinical Development Plan & Trial Site Selection";
export const DOCUMENT_TITLE = `${PRODUCT_NAME} — ${PRODUCT_TAGLINE}`;