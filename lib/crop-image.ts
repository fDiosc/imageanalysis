/**
 * Crop an image to a polygon shape using HTML Canvas.
 * All coordinates are in pixel space relative to the image.
 */
export function cropImageToPolygon(
  imageDataUrl: string,
  polygonPixels: [number, number][],
  imageWidth: number,
  imageHeight: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";

    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = imageWidth;
      canvas.height = imageHeight;
      const ctx = canvas.getContext("2d");

      if (!ctx) {
        reject(new Error("Could not get canvas context"));
        return;
      }

      // Draw clipping path from polygon
      ctx.beginPath();
      polygonPixels.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
      ctx.clip();

      // Draw image within the clip
      ctx.drawImage(img, 0, 0, imageWidth, imageHeight);

      resolve(canvas.toDataURL("image/png"));
    };

    img.onerror = () => reject(new Error("Failed to load image for cropping"));
    img.src = imageDataUrl;
  });
}

/**
 * Convert geographic coordinates (lon/lat) to pixel coordinates
 * given a bounding box and image dimensions.
 */
export function geoToPixel(
  lon: number,
  lat: number,
  bbox: [number, number, number, number],
  width: number,
  height: number
): [number, number] {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const x = ((lon - minLon) / (maxLon - minLon)) * width;
  const y = ((maxLat - lat) / (maxLat - minLat)) * height;
  return [x, y];
}
