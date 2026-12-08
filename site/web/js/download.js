// /download
import { bindDownloads } from "./lib/downloads.js";
import { bindStepper } from "./lib/stepper.js";

bindDownloads();
bindStepper(document.querySelector("[data-stepper]"));
