"use client";

import React, { useState, useEffect } from "react";

interface NumericInputProps {
  value: number;
  onChangeValue: (num: number) => void;
  min?: number;
  max?: number;
  allowDecimal?: boolean;
  className?: string;
  placeholder?: string;
  title?: string;
}

export function NumericInput({
  value,
  onChangeValue,
  min,
  max,
  allowDecimal = true,
  className = "",
  placeholder,
  title,
}: NumericInputProps) {
  const [text, setText] = useState(() => String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setText(String(value));
    }
  }, [value, focused]);

  const commit = (raw: string) => {
    const cleaned = raw.trim();
    const parsed = allowDecimal ? parseFloat(cleaned) : parseInt(cleaned, 10);
    if (!Number.isFinite(parsed)) {
      setText(String(value));
      return;
    }
    let finalVal = parsed;
    if (min !== undefined && finalVal < min) finalVal = min;
    if (max !== undefined && finalVal > max) finalVal = max;
    setText(String(finalVal));
    onChangeValue(finalVal);
  };

  return (
    <input
      type="text"
      inputMode={allowDecimal ? "decimal" : "numeric"}
      value={text}
      placeholder={placeholder}
      title={title}
      className={className}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        commit(text);
      }}
      onChange={(e) => {
        const val = e.target.value;
        // Allow empty string or partial decimal typing (e.g. "0.", ".5")
        const regex = allowDecimal ? /^[0-9]*\.?[0-9]*$/ : /^[0-9]*$/;
        if (!regex.test(val)) return;
        setText(val);
        const parsed = allowDecimal ? parseFloat(val) : parseInt(val, 10);
        if (Number.isFinite(parsed)) {
          onChangeValue(parsed);
        }
      }}
    />
  );
}
