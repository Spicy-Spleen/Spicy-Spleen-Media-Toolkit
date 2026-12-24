// docs/34 C4 and C5: a smaller picture by its short side ("1080p" of a vertical video is 1080 wide). Never enlarged, the
// shape kept. Written as an expression because FFmpeg turns phone videos the right way up before the filters, so only
// FFmpeg knows which side is the short one.

/**
 * The scale filter for a short side. The long side is rounded to an even number (H.264 needs that); the last part keeps
 * the pixels square when the rounding is all that changed, and leaves a video with truly non-square pixels as it was.
 */
export function shortSideFilter(short: number): string {
  const side = (s: string) => `trunc(min(${short},${s})/2)*2`;
  return `scale=w='if(gte(iw,ih),-2,${side("iw")})':h='if(gte(iw,ih),${side("ih")},-2)':flags=lanczos,setsar='if(lt(abs(sar-1),0.02),1,sar)'`;
}
