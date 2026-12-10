"use client";

import React, { useEffect, useState } from "react";
import { resolveArtifactUrl } from "@/lib/media";

interface ArtifactImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
}

export const ArtifactImage: React.FC<ArtifactImageProps> = ({ src = "", alt = "", ...props }) => {
  const isArtifact = src.startsWith("artifact://");
  const [resolvedSrc, setResolvedSrc] = useState<string>(isArtifact ? "" : src);

  useEffect(() => {
    let active = true;
    if (!isArtifact) {
      setResolvedSrc(src);
      return;
    }
    resolveArtifactUrl(src).then((url) => {
      if (active) setResolvedSrc(url);
    });
    return () => {
      active = false;
    };
  }, [src, isArtifact]);

  if (!resolvedSrc) {
    return (
      <span className="inline-block rounded-lg border border-neutral-800 bg-neutral-900/60 px-3 py-2 text-xs text-neutral-500">
        Loading image...
      </span>
    );
  }

  return <img src={resolvedSrc} alt={alt} {...props} />;
};
