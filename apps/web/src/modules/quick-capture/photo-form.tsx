'use client';

import { useEffect, useState } from 'react';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Skeleton } from '@/components/ui/skeleton';
import { preparePhoto } from './prepare-photo';

interface PhotoFormProps {
  /** The chosen picture. Mount a new form (with a `key`) for another one. */
  file: File;
  onSave: (photo: Blob, caption: string) => void;
  onChooseAnother: () => void;
}

/** The chosen picture with room for a few words about it (ENT-14). */
export function PhotoForm({ file, onSave, onChooseAnother }: PhotoFormProps) {
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [caption, setCaption] = useState('');

  useEffect(() => {
    let url: string | undefined;
    let left = false;
    preparePhoto(file).then(
      (blob) => {
        if (left) return;
        url = URL.createObjectURL(blob);
        setPhoto({ blob, url });
      },
      () => {
        if (!left) setFailed(true);
      },
    );
    return () => {
      left = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [file]);

  if (failed) {
    return (
      <div className="grid justify-items-start gap-3">
        <Alert variant="destructive">This picture couldn’t be read. Try a JPEG or PNG.</Alert>
        <Button variant="outline" onClick={onChooseAnother}>
          Choose another
        </Button>
      </div>
    );
  }

  return (
    <form
      className="grid items-start gap-4 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (photo) onSave(photo.blob, caption.trim());
      }}
    >
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- a local preview, not a remote file
        <img
          src={photo.url}
          alt="Your photo"
          className="max-h-56 w-auto max-w-full justify-self-center rounded-lg sm:max-h-80"
        />
      ) : (
        <Skeleton className="h-56 w-full" />
      )}
      <div className="grid gap-4">
        <FormField label="Caption">
          <textarea
            autoFocus
            rows={3}
            maxLength={10_000}
            value={caption}
            placeholder="Write something about it"
            className="border-input bg-background rounded-md border px-3 py-2 text-base"
            onChange={(event) => {
              setCaption(event.target.value);
            }}
          />
        </FormField>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!photo}>
            Save photo
          </Button>
          <Button variant="outline" type="button" onClick={onChooseAnother}>
            Choose another
          </Button>
        </div>
      </div>
    </form>
  );
}
