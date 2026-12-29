// What other features may ask of the thumbnail store (the presenter's next-hold image).
import type { Hold } from '@sage/app-core/talk-folder';

export interface ThumbnailsApi {
  /** A URL the app windows can show for the hold's thumbnail (sage-film://...), if it has one. */
  url(hold: Hold): string | undefined;
  /** Renders every hold that has no fresh thumbnail yet. */
  requestAll(): void;
  /** Stops rendering and closes the hidden thumbnail film (the app is quitting). */
  dispose(): void;
}
