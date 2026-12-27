import { Lock } from "lucide-react";
import { ChannelIcon } from "./icons";

/** A small, real example of the product for the sign-in page, drawn with the desk's own timeline styles. */
export function SignInExample() {
  return (
    <figure className="bg-paper text-ink rounded-md px-7 py-6 min-[1600px]:px-8 min-[1600px]:py-8 min-[1600px]:text-[15px]" aria-label="Example: how a number in a message is sealed">
      <p className="soft text-[12px] font-medium uppercase tracking-[0.06em] mb-3">What the student sends</p>
      <div><div className="ev" style={{ paddingBottom: 0 }}>
        <time>10:42 AM</time>
        <span className="ic"><ChannelIcon channel="whatsapp" /></span>
        <div><h3>WhatsApp <span>from Aarav</span></h3><p>Papa se baat kariye, 00000 48874</p></div>
      </div></div>
      <div className="my-6 min-[1600px]:my-7" style={{ borderTop: "1px solid var(--color-line)" }} />
      <p className="soft text-[12px] font-medium uppercase tracking-[0.06em] mb-3">What the counsellor sees</p>
      <div><div className="ev" style={{ paddingBottom: 0 }}>
        <time>10:42 AM</time>
        <span className="ic"><ChannelIcon channel="whatsapp" /></span>
        <div><h3>WhatsApp <span>from Aarav</span></h3><p>Papa se baat kariye, <span className="seal"><Lock aria-hidden />number sealed</span></p></div>
      </div></div>
      <figcaption className="soft text-sm mt-5" style={{ paddingLeft: 104 }}>Recorded in the access register.</figcaption>
    </figure>
  );
}
