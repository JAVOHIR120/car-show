/**
 * Motion blur for spinning wheels, without a post-processing pass.
 *
 * A wheel that turns several degrees per frame shows its fine patterns (tread blocks, rim bolts,
 * sidewall lettering) jumping from place to place: they flicker or seem to run backwards. A camera
 * hides that with exposure time. Here the wheel is drawn several times per frame, at angles spread
 * over the arc it travelled during the frame, and every pixel keeps exactly one of those copies.
 * Each copy is ordinary opaque geometry, so depth, lighting and what shows between the spokes all
 * stay correct.
 *
 * Which copy a pixel keeps comes from an ordered 4x4 dither matrix: neighbouring pixels always
 * hold different copies, so the mix is as fine as the screen allows (no clumps, no hatching), and
 * the assignment rotates every frame, so each pixel shows every copy in turn. The eye and the
 * display average that into a smooth streak.
 */

/** Copy counts the 4x4 matrix can split evenly. */
export const SPIN_BLUR_COPIES = [2, 4, 8, 16];

const PARS = /* glsl */ `
uniform float uSpinBins;
uniform float uSpinBin;
uniform float uSpinPhase;
const int SPIN_BAYER[16] = int[16]( 0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5 );
`;

const BODY = /* glsl */ `
if ( uSpinBins > 1.5 ) {
	ivec2 spinCell = ivec2( gl_FragCoord.xy ) & 3;
	int spinLevel = ( SPIN_BAYER[ spinCell.y * 4 + spinCell.x ] + int( uSpinPhase ) ) & 15;
	if ( ( spinLevel * int( uSpinBins ) ) / 16 != int( uSpinBin ) ) discard;
}
`;

function patch(shader, uniforms) {
  Object.assign(shader.uniforms, uniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${PARS}`)
    .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n${BODY}`);
}

/**
 * A copy of `source` that draws only the pixels of its own sub-frame bin.
 * @param {Material} source
 * @param {{uSpinBins:{value:number}, uSpinBin:{value:number}, uSpinPhase:{value:number}}} uniforms
 *        uSpinBins is shared by every copy of one wheel (1 = draw everything), uSpinBin is this
 *        copy's index, uSpinPhase (0..15) rotates the pixel assignment from frame to frame
 */
export function spinBlurMaterial(source, uniforms) {
  const material = source.clone();
  material.onBeforeCompile = (shader) => patch(shader, uniforms);
  // Every copy compiles to the same program; only the uniform values differ.
  material.customProgramCacheKey = () => 'spin-blur';
  return material;
}
