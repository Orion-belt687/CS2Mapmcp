/// <reference path="./old-api.d.ts" />
import { run } from "@local/helper";
import { value } from "./value.js";
run(value);
throw new Error("This script must never execute");
