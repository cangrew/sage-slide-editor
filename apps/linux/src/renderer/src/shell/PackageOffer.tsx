import { send } from '../store.ts';

/** The offer to make a plain talk folder a `.talk` package (PackageOfferBar). */
export function PackageOffer() {
  return (
    <div className="package-offer">
      <span>This talk is a plain folder. Make it a .talk package so it opens with SAGE Talk?</span>
      <button type="button" onClick={() => send({ type: 'talk.convertToPackage' })}>Convert…</button>
      <button type="button" className="quiet" onClick={() => send({ type: 'talk.dismissPackageOffer' })}>Not Now</button>
    </div>
  );
}
