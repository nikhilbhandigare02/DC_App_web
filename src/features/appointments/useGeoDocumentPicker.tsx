import { useEffect, useRef, useState, type ReactNode } from 'react';
import ReactCrop, { type PercentCrop, type PixelCrop } from 'react-image-crop';
import 'react-image-crop/dist/ReactCrop.css';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';
import { LoadingOverlay } from '../../components/ui/LoadingOverlay';
import { toast } from '../../lib/toast';
import { GeoTagError, geoTagImage, getCurrentPosition } from '../../utils/geoTag';

type IdProofSource = 'camera' | 'gallery' | 'pdf';

type Step =
  | { kind: 'source'; resolve: (source: IdProofSource | null) => void }
  | { kind: 'camera'; resolve: (blob: Blob | null) => void }
  | { kind: 'crop'; blob: Blob; resolve: (blob: Blob | null) => void }
  | { kind: 'confirm'; file: File; resolve: (keep: boolean) => void }
  | null;

function pickLocalFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    // Fires when the dialog is dismissed without choosing anything.
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Live camera view with a Capture button — resolves a JPEG blob of the frame. */
function CameraCaptureModal({ onCapture, onCancel }: { onCapture: (blob: Blob) => void; onCancel: () => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('This browser can’t open the camera.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
          setReady(true);
        }
      } catch {
        setError('Could not open the camera. Check the camera permission.');
      }
    }
    void start();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  function capture() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (blob) onCapture(blob);
        else setError('Could not capture the photo.');
      },
      'image/jpeg',
      0.95,
    );
  }

  return (
    <Modal
      open
      onClose={onCancel}
      width={560}
      title="Take photo"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={capture} disabled={!ready || !!error}>
            Capture
          </Button>
        </>
      }
    >
      {error ? (
        <p className="py-8 text-center text-sm font-medium text-error">{error}</p>
      ) : (
        <video ref={videoRef} playsInline muted className="max-h-[60vh] w-full rounded-md bg-black" />
      )}
    </Modal>
  );
}

/**
 * Crop step shown right after a camera capture. Drag the corners / edges to choose the area; "Crop" keeps just that
 * area, "Use full photo" keeps the whole capture, "Retake" discards it. Resolves the JPEG to use (or null = discard).
 */
function CropPhotoModal({ blob, onDone }: { blob: Blob; onDone: (blob: Blob | null) => void }) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [crop, setCrop] = useState<PercentCrop | undefined>(undefined);
  const [completed, setCompleted] = useState<PixelCrop | null>(null);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    const objectUrl = URL.createObjectURL(blob);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [blob]);

  function applyCrop() {
    const img = imgRef.current;
    if (!img || !completed || completed.width < 2 || completed.height < 2) {
      onDone(blob); // nothing selected: keep the whole photo
      return;
    }
    setWorking(true);
    // The crop is in displayed pixels; scale it to the photo's real pixels.
    const scaleX = img.naturalWidth / img.width;
    const scaleY = img.naturalHeight / img.height;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(completed.width * scaleX);
    canvas.height = Math.round(completed.height * scaleY);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      onDone(blob);
      return;
    }
    ctx.drawImage(
      img,
      completed.x * scaleX,
      completed.y * scaleY,
      completed.width * scaleX,
      completed.height * scaleY,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    canvas.toBlob((out) => onDone(out ?? blob), 'image/jpeg', 0.95);
  }

  return (
    <Modal
      open
      onClose={() => onDone(null)}
      width={620}
      title="Crop photo"
      footer={
        <>
          <Button variant="secondary" onClick={() => onDone(null)} disabled={working}>
            Retake
          </Button>
          <Button variant="secondary" onClick={() => onDone(blob)} disabled={working}>
            Use full photo
          </Button>
          <Button onClick={applyCrop} disabled={working || !completed}>
            Crop
          </Button>
        </>
      }
    >
      <div className="flex max-h-[62vh] justify-center overflow-auto rounded-md bg-surface-variant p-2">
        {url && (
          <ReactCrop crop={crop} onChange={(_, percent) => setCrop(percent)} onComplete={(px) => setCompleted(px)} keepSelection>
            <img ref={imgRef} src={url} alt="Captured photo" className="max-h-[56vh] w-auto" />
          </ReactCrop>
        )}
      </div>
      <p className="mt-2 text-center text-xs text-text-tertiary">Drag on the photo to select the area to keep.</p>
    </Modal>
  );
}

/** "Keep or discard" step shown right after a capture/pick. */
function ConfirmPreviewModal({ file, onDecide }: { file: File; onDecide: (keep: boolean) => void }) {
  const isImage = file.type.startsWith('image/');
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!isImage) return;
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file, isImage]);

  return (
    <Modal
      open
      onClose={() => onDecide(false)}
      width={560}
      title="Preview"
      footer={
        <>
          <Button variant="secondary" onClick={() => onDecide(false)}>
            Discard
          </Button>
          <Button onClick={() => onDecide(true)}>Use</Button>
        </>
      }
    >
      {isImage && url ? (
        <img src={url} alt="Preview" className="max-h-[60vh] w-full rounded-md object-contain" />
      ) : (
        <p className="py-8 text-center text-sm font-medium text-text-primary">{file.name}</p>
      )}
    </Modal>
  );
}

/**
 * Picking Client Photo / ID Proof files with geo-tagging, the browser version
 * of the mobile app's `GeoDocumentPicker`:
 *  - Client Photo: camera only, cropped, then geo-tagged.
 *  - ID Proof: camera (cropped), gallery or a PDF — no geo-tag.
 * Every file goes through a "Use / Discard" preview first. Render [pickerUi]
 * once in the component that uses it.
 */
export function useGeoDocumentPicker(): {
  pickClientPhoto: () => Promise<File | null>;
  pickIdProof: () => Promise<File | null>;
  pickerUi: ReactNode;
} {
  const [step, setStep] = useState<Step>(null);
  /** Message shown in a blocking loader while the location is fetched / the photo is geo-tagged. */
  const [busyMessage, setBusyMessage] = useState<string | null>(null);

  async function withLoader<T>(message: string, work: () => Promise<T>): Promise<T> {
    setBusyMessage(message);
    try {
      return await work();
    } finally {
      setBusyMessage(null);
    }
  }

  function ask<T>(make: (resolve: (value: T) => void) => Step): Promise<T> {
    return new Promise<T>((resolve) => {
      setStep(
        make((value) => {
          setStep(null);
          resolve(value);
        }),
      );
    });
  }

  /** Geo-tags [blob] (shows the reason and returns null when it can't). */
  async function tag(blob: Blob): Promise<File | null> {
    try {
      return await withLoader('Geo-tagging photo...', () => geoTagImage(blob));
    } catch (err) {
      toast.error(err instanceof GeoTagError ? err.message : 'Could not geo-tag the photo. Please try again.');
      return null;
    }
  }

  async function ensureLocation(): Promise<boolean> {
    try {
      await withLoader('Getting your location...', () => getCurrentPosition());
      return true;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not get your location.');
      return false;
    }
  }

  async function confirm(file: File | null): Promise<File | null> {
    if (!file) return null;
    const keep = await ask<boolean>((resolve) => ({ kind: 'confirm', file, resolve }));
    return keep ? file : null;
  }

  async function captureFromCamera(geoTag = true): Promise<File | null> {
    if (geoTag && !(await ensureLocation())) return null;
    const shot = await ask<Blob | null>((resolve) => ({ kind: 'camera', resolve }));
    if (!shot) return null;
    // Crop first, so the geo stamp is drawn on the cropped photo. Retake / close = discard the capture.
    const blob = await ask<Blob | null>((resolve) => ({ kind: 'crop', blob: shot, resolve }));
    if (!blob) return null;
    // ID Proof is not geo-tagged: use the photo as is.
    if (!geoTag) return new File([blob], `photo_${Date.now()}.jpg`, { type: 'image/jpeg' });
    return tag(blob);
  }

  async function pickClientPhoto(): Promise<File | null> {
    return confirm(await captureFromCamera());
  }

  async function pickIdProof(): Promise<File | null> {
    const source = await ask<IdProofSource | null>((resolve) => ({ kind: 'source', resolve }));
    if (!source) return null;
    let file: File | null = null;
    if (source === 'pdf') {
      file = await pickLocalFile('.pdf,application/pdf');
    } else if (source === 'camera') {
      file = await captureFromCamera(false);
    } else {
      const picked = await pickLocalFile('image/jpeg,image/png,.jpg,.jpeg,.png');
      file = picked; // ID Proof is not geo-tagged
    }
    return confirm(file);
  }

  const pickerUi = (
    <>
      {step?.kind === 'source' && (
        <Modal
          open
          onClose={() => step.resolve(null)}
          width={380}
          title="Add ID Proof"
        >
          <div className="flex flex-col gap-2">
            <Button variant="secondary" onClick={() => step.resolve('camera')}>
              Take photo
            </Button>
            <Button variant="secondary" onClick={() => step.resolve('gallery')}>
              Choose from gallery
            </Button>
            <Button variant="secondary" onClick={() => step.resolve('pdf')}>
              Choose PDF
            </Button>
          </div>
        </Modal>
      )}
      {step?.kind === 'camera' && (
        <CameraCaptureModal onCapture={(blob) => step.resolve(blob)} onCancel={() => step.resolve(null)} />
      )}
      {step?.kind === 'crop' && <CropPhotoModal blob={step.blob} onDone={step.resolve} />}
      {step?.kind === 'confirm' && <ConfirmPreviewModal file={step.file} onDecide={step.resolve} />}
      {busyMessage && <LoadingOverlay message={busyMessage} />}
    </>
  );

  return { pickClientPhoto, pickIdProof, pickerUi };
}
