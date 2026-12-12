import type { Metadata } from "next";
import Navigation from "@/components/Navigation";
import Footer from "@/components/Footer";
import { CoverageExplorer } from "@/components/coverage/CoverageExplorer";
import { US_STATE_OPTIONS } from "@/lib/coverage-model";

export const revalidate = 60;

export const metadata: Metadata = {
  title: "Coverage",
  description: "Explore what Bourbon Signal can show by state, city, and store without confusing store listings with current bottle availability.",
  alternates: { canonical: "/coverage" },
  robots: {
    index: true,
    follow: true,
  },
};

export default async function CoveragePage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string | string[] }>;
}) {
  const params = await searchParams;
  const requestedState = Array.isArray(params.state) ? params.state[0] : params.state;
  const initialStateCode = typeof requestedState === "string" ? requestedState.trim().toUpperCase() : "";

  return (
    <>
      <Navigation />
      <CoverageExplorer options={US_STATE_OPTIONS} initialStateCode={initialStateCode} />
      <Footer />
    </>
  );
}
