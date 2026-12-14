import type { Metadata } from "next";
import styles from "./playground.module.css";
import { TempListClient } from "./_components/temp-list-client";

export const metadata: Metadata = {
  title: "Daylily Catalog Playground",
  description:
    "Build a daylily catalog, edit listings, and download a spreadsheet or printable cards without an account.",
  alternates: { canonical: "/playground" },
  robots: { index: false, follow: false },
};

export default function PlaygroundPage() {
  return (
    <div className={styles.workspace}>
      <TempListClient />
    </div>
  );
}
