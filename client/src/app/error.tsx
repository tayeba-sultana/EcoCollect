"use client";
import { Notice } from "@/core";
export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <Notice code="500">
      Something went wrong. <button onClick={reset}>Try again</button>
    </Notice>
  );
}
