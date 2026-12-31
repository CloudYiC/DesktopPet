#ifndef CLOUDYI_SCROLL_STITCH_H
#define CLOUDYI_SCROLL_STITCH_H

#ifdef __cplusplus
extern "C" {
#endif

/* Both images are top-down BGRA, width * 4 bytes per row. Alpha is ignored.
 * 1: downward scroll. Keep old_height - height + *shift + *seam rows of
 *    the output and append current[*seam .. height), growing by *shift.
 * 0: no measurable change. -1: invalid input or unreliable alignment.
 * Keep the previous reference frame unchanged for either non-success result.
 */
int cy_scroll_match(const unsigned char *previous, const unsigned char *current,
                    int width, int height, int *shift, int *seam);

#ifdef __cplusplus
}
#endif

#endif
