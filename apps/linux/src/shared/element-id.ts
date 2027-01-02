// The element ids build.timing accepts: plain CSS identifiers, so '#' + id selects that element only.
// Zod-free, so the renderer can test an id without loading the command schemas.
export const ELEMENT_ID_PATTERN = /^[A-Za-z_][\w-]*$/;

export const isElementId = (id: string): boolean => ELEMENT_ID_PATTERN.test(id);
