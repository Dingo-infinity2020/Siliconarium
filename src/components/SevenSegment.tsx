import React from 'react';

// Standard 7-segment bitmask: bits [a, b, c, d, e, f, g]
const SEG_MAP: Record<string, number> = {
  '0': 0b1111110,
  '1': 0b0110000,
  '2': 0b1101101,
  '3': 0b1111001,
  '4': 0b0110011,
  '5': 0b1011011,
  '6': 0b1011111,
  '7': 0b1110000,
  '8': 0b1111111,
  '9': 0b1111011,
  'P': 0b1100111,
  'A': 0b1110111,
  'X': 0b0110111, // H-like glyph for multiplier on 7-seg
  'H': 0b0110111,
  '-': 0b0000001,
  ' ': 0b0000000,
};

interface DigitProps {
  char: string;
  dp?: boolean;
  color?: 'red' | 'amber';
  height?: number;
}

export const SevenSegDigit: React.FC<DigitProps> = ({
  char,
  dp = false,
  color = 'red',
  height = 34,
}) => {
  const mask = SEG_MAP[char.toUpperCase()] ?? 0;
  const onFill = color === 'amber' ? '#F5BD41' : '#FF473E';
  const offFill = color === 'amber' ? '#2B2212' : '#2C1515';

  const isX = char.toUpperCase() === 'X';
  const seg = (bit: number) => ((mask >> bit) & 1 ? onFill : offFill);

  return (
    <svg
      viewBox="0 0 26 42"
      style={{ height, width: Math.round((height * 26) / 42) }}
      aria-hidden="true"
      className="shrink-0"
    >
      {isX ? (
        <>
          {/* Faint 7-seg ghost backdrop + crisp LED diagonal X for multiplier clarity */}
          <polygon points="5,2 19,2 17,5 7,5" fill={offFill} />
          <polygon points="4,37 16,37 18,40 2,40" fill={offFill} />
          <polygon points="5,19 18,19 20,21 18,23 5,23 3,21" fill={offFill} />
          <polygon points="4,10 7,10 19,32 16,32" fill={onFill} />
          <polygon points="16,10 19,10 7,32 4,32" fill={onFill} />
        </>
      ) : (
        <>
          {/* a (top) */}
          <polygon points="5,2 19,2 17,5 7,5" fill={seg(6)} />
          {/* b (top-right) */}
          <polygon points="20,3 22,5 21,19 19,20 17,18 18,6" fill={seg(5)} />
          {/* c (bottom-right) */}
          <polygon points="19,22 21,23 20,37 18,39 16,36 17,24" fill={seg(4)} />
          {/* d (bottom) */}
          <polygon points="4,37 16,37 18,40 2,40" fill={seg(3)} />
          {/* e (bottom-left) */}
          <polygon points="3,22 5,24 4,36 2,39 1,37 2,23" fill={seg(2)} />
          {/* f (top-left) */}
          <polygon points="4,3 6,6 5,18 3,20 2,19 3,5" fill={seg(1)} />
          {/* g (middle) */}
          <polygon points="5,19 18,19 20,21 18,23 5,23 3,21" fill={seg(0)} />
          {/* decimal point */}
          <circle cx="24" cy="38.5" r="1.7" fill={dp ? onFill : offFill} />
        </>
      )}
    </svg>
  );
};

interface SixDigitTubeProps {
  digits: string; // exactly 6 chars
  dpIndex?: number; // 0..5 decimal point position
  color?: 'red' | 'amber';
  label: string;
}

export const SixDigitTube: React.FC<SixDigitTubeProps> = ({
  digits,
  dpIndex = -1,
  color = 'red',
  label,
}) => {
  const padded = digits.padStart(6, '0').slice(-6);
  return (
    <div
      className="flex items-center gap-0.5 rounded bg-[#0C0E0D] px-2.5 py-1.5 border border-[#2B3330]"
      role="status"
      aria-label={label}
    >
      {padded.split('').map((ch, idx) => (
        <SevenSegDigit key={idx} char={ch} dp={idx === dpIndex} color={color} height={32} />
      ))}
    </div>
  );
};

interface TwoDigitTubeProps {
  digits: string; // 2 chars
  color?: 'red' | 'amber';
  label: string;
}

export const TwoDigitTube: React.FC<TwoDigitTubeProps> = ({
  digits,
  color = 'amber',
  label,
}) => {
  const padded = digits.padStart(2, ' ').slice(-2);
  return (
    <div
      className="flex items-center gap-0.5 rounded bg-[#0C0E0D] px-2 py-1.5 border border-[#2B3330]"
      role="status"
      aria-label={label}
    >
      {padded.split('').map((ch, idx) => (
        <SevenSegDigit key={idx} char={ch} color={color} height={32} />
      ))}
    </div>
  );
};
