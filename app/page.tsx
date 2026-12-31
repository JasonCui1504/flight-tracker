import { Suspense } from "react";
import Tracker from "./Tracker";

export default function Page() {
  return (
    <Suspense>
      <Tracker />
    </Suspense>
  );
}
