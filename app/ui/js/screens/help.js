// Help: how it works in six plain steps. Text only. No links, no external addresses.
import { h } from "../dom.js";
import { em, pageHeader } from "../kit.js";

const STEPS = [
  ["Make the keys here", "Your 24 words are turned into 1,024 one-time keys and one root that stands for all of them. The words and the keys never leave this computer."],
  ["The online side asks", "On the connected computer, the once command reads your account from the chain and shows a request: the next nonce, the next unused key, and what to sign."],
  ["Bring the request here", "Scan its animated QR with this computer's camera, or paste the text, or open the file. The request holds no secret."],
  ["Read what you are signing", "The app turns the action into plain words and lists every check it ran. Unknown calls are shown in red. You confirm by holding a button."],
  ["One key signs, then it is retired", "The app burns the key in its own record first, then signs. The contract accepts each key once and refuses it forever after. A quantum computer that learns a spent key learns nothing it can use."],
  ["Hand the signature back", "The signature leaves as an animated QR or a file. The online computer sends it. Rotate to a fresh tree before the last keys run out; the app warns you at 100 and 20."],
];

const FAQ = [
  ["If you lose the computer", "Type your 24 words into Restore on another computer. The same keys come back. The app then follows the chain's next key number, so it cannot reuse a spent key."],
  ["If a request looks old", "The app refuses it. If this computer already signed a higher nonce, an old request could lead to a key being used twice."],
  ["Why there is no internet here", "A signer that cannot connect cannot leak. You can check it yourself under Settings, Prove it's offline."],
];

export function helpScreen(root) {
  root.append(h("div", { class: "page help" },
    pageHeader({ title: ["How it ", em("works")], sub: "Six steps, in plain words." }),
    h("ol", { class: "help-steps" }, STEPS.map(([t, d], i) => h("li", {}, h("span", { class: "help-n mono" }, String(i + 1).padStart(2, "0")), h("div", {}, h("h2", { class: "help-t" }, t), h("p", { class: "help-d" }, d))))),
    h("hr", { class: "rule" }),
    h("section", { class: "help-faq", "aria-label": "Common questions" }, FAQ.map(([q, a]) => h("div", { class: "faq-row" }, h("h3", { class: "faq-q" }, q), h("p", { class: "faq-a" }, a))))));
}
