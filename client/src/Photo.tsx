"use client";
import Image from "next/image";
import { useEffect } from "react";
import { toast } from "sonner";
import { api } from "./core";

export type Photo = { file: File; src: string };

export function usePhotoCleanup(photo?: Photo) {
  useEffect(() => {
    if (photo) return () => URL.revokeObjectURL(photo.src);
  }, [photo]);
}

export function PhotoField({
  label,
  current,
  photo,
  change,
  required = false,
}: {
  label: string;
  current?: string;
  photo?: Photo;
  change: (value?: Photo) => void;
  required?: boolean;
}) {
  const src = photo?.src || current;
  return (
    <div className="stack">
      {src && (
        <Image
          unoptimized
          src={src}
          width={160}
          height={120}
          alt={label + " preview"}
          className="rounded-xl max-h-36 object-contain"
        />
      )}
      <label>
        {label}
        <small>JPEG, PNG or WebP · up to 3 MB</small>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          required={required && !photo}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (!file) return;
            e.target.value = "";
            if (
              file.size > 3000000 ||
              !["image/jpeg", "image/png", "image/webp"].includes(file.type)
            )
              return void toast.error("Choose a JPEG, PNG or WebP up to 3 MB");
            change({ file, src: URL.createObjectURL(file) });
          }}
        />
      </label>
      {photo && (
        <button type="button" className="secondary" onClick={() => change()}>
          Clear selection
        </button>
      )}
    </div>
  );
}

export function sendPhoto<T>(path: string, photo: Photo) {
  const form = new FormData();
  form.set("image", photo.file);
  return api<T>(path, form);
}
