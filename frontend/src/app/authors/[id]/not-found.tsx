// P-32 404 boundary: unknown or deactivated author (ACC-12). The app's 404 page with its own title: Next.js takes
// a 404's metadata from the not-found file, not from the page's generateMetadata.
// Rendering: Static.
import type { Metadata } from "next";

export { default } from "@/app/not-found";
export const metadata: Metadata = { title: "Author not found" };
