import { ImageResponse } from 'next/og';
import { AppIcon } from '@/modules/brand/app-icon';

const SIZES = ['192', '512'];

// Drawn once at build time; any other size is not found.
export const dynamic = 'force-static';
export const dynamicParams = false;
export const generateStaticParams = () => SIZES.map((size) => ({ size }));

/** The installed app's icons, listed in manifest.ts. */
export async function GET(_request: Request, { params }: { params: Promise<{ size: string }> }) {
  const size = Number((await params).size);
  return new ImageResponse(<AppIcon size={size} />, { width: size, height: size });
}
