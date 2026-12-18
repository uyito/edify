# Per-photo grading

Edify Local uses a small regression model for exposure. It combines the result with highlight
and shadow checks, a style preset and explicit notes. Where a technical exposure correction
is appropriate, the estimate contributes 35% after limiting the direction and magnitude.
Cinematic and club lighting use their own low-light rules. The other sliders use rules
and presets. There is no automatic occasion classifier.

The bundled [YuNet detector](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet)
measures luminance inside the most prominent high-confidence face in a local preview. Edify retains
no identity or face embeddings. If detection fails it can use the frame centre as a weaker cue.
The resulting adjustments affect the whole image. A person mask is needed only for background tools.
The 2023mar ONNX file matches the upstream SHA-256
`8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4`.
Its MIT license is beside the model.

Online providers receive the preview, settings, notes and image statistics. The shared prompt
includes the gallery medians for encoded luminance, luminance standard deviation and HSV saturation.
These describe examples, not ideal values. The reference images are neither bundled nor sent
to providers. Edify validates the returned parameters before rendering. No edits train a provider
through this code.

## Training and evaluation

Run `npx tsx scripts/train-exposure.ts /path/to/gallery/*/*` from the repository root to
replace `src/shared/exposure-model.json` with a fit on your own finished photos. Use one directory
per subject, such as `wedding` or `pets`. Review the resulting medians before deployment.
The trainer creates seven linear-light exposure variants from −1.5 through +1.5 EV at half-stop
intervals. It reserves every fifth sorted file before augmentation. A regularized linear regression
predicts the inverse offset from brightness, contrast, clipping fractions and saturation.

The current fit used 212 photos (1,484 variants). On 54 held-out photos (378 variants), mean
absolute error was 0.57 EV versus 0.86 EV for predicting zero. Gallery medians use all 266 files.
This tests synthetic exposure recovery only. It does not measure aesthetic quality, evaluate the
final blended grade, or establish generalization to other cameras. Small groups and similar
scenes limit the results. Finished samples lack paired original files or known slider settings.

## Reference sources

The following public collections contributed measurements. Rights remain with their creators.
Public availability alone does not establish a stock license. Review rights before commercial use.
Only derived coefficients and aggregate statistics are included here.

- [Wedding gallery and banners](https://github.com/PriontoAbdullah/Wedding-Photography-Service/tree/f635443/client/src/images) and [birthday gallery](https://github.com/Rupabhaskar/BirthdayPhotography/tree/d8b248f/public)
- [Memorial service planning and family details](https://github.com/2mags-sites/barringtons-funeral-services/tree/5040417/assets/images), a proxy for memorial lighting with only four examples
- [Interiors](https://github.com/madeleinejdavis/interiors.madeleinedavis.com/tree/4a40e64/img), [dogs](https://github.com/paulaehab/Project-Write-an-Algorithm-for-a-Dog-Breed-Identification-App/tree/09966ca/images), [wildlife](https://github.com/deanwraith24/photographic-portfolio/tree/1c54480/assets/img)
- [Landscapes](https://github.com/limonlikesjpeg/limonlikesjpeg.github.io/tree/fbe151b), [monochrome gallery](https://github.com/fonnycode/photo-portfolio/tree/0a0c167/img) and [architecture, atmospheric scenes, mountains, nature and monochrome collection](https://github.com/dharmx/walls/tree/e8d8a42)
- [Twenty Seventeen CC0 stock selections](https://github.com/WordPress/wordpress-develop/blob/trunk/src/wp-content/themes/twentyseventeen/readme.txt) from Unsplash and StockSnap
