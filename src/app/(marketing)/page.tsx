import { DataStory } from "@/components/marketing/DataStory";
import { FeatureGrid } from "@/components/marketing/FeatureGrid";
import { Hero } from "@/components/marketing/Hero";

export default function MarketingHomePage() {
  return (
    <main>
      <Hero />
      <FeatureGrid />
      <DataStory />
    </main>
  );
}
