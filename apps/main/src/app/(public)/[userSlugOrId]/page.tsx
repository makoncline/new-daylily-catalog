import {
  generatePublicProfilePageMetadata,
  renderPublicProfilePage,
} from "./_lib/public-profile-page";

export const dynamic = "force-dynamic";
export const dynamicParams = true;

interface PageProps {
  searchParams?: Promise<{ live?: string | string[] }>;
  params: Promise<{
    userSlugOrId: string;
  }>;
}

export async function generateMetadata({ params }: PageProps) {
  const { userSlugOrId } = await params;
  return generatePublicProfilePageMetadata({
    requestedPage: 1,
    userSlugOrId,
  });
}

export default async function Page({ params, searchParams }: PageProps) {
  const { userSlugOrId } = await params;
  return renderPublicProfilePage({
    live: (await searchParams)?.live === "1",
    requestedPage: 1,
    userSlugOrId,
  });
}
