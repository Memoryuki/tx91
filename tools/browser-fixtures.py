"""Generate non-private WAV/PNG fixtures; browser-test.cjs records its own WebM."""
import math
import struct
import wave
import zlib
from pathlib import Path

output = Path(__file__).resolve().parents[1] / 'output' / 'playwright'
output.mkdir(parents=True, exist_ok=True)
with wave.open(str(output / 'sample.wav'), 'wb') as audio:
    audio.setparams((1, 2, 44100, 0, 'NONE', 'not compressed'))
    audio.writeframes(b''.join(struct.pack('<h', int(8000 * math.sin(2 * math.pi * 440 * n / 44100))) for n in range(3 * 44100)))


def png_chunk(kind, payload):
    return struct.pack('>I', len(payload)) + kind + payload + struct.pack('>I', zlib.crc32(kind + payload))


width, height = 160, 120
pixels = (b'\x00' + b'\x22\xcc\x66' * width) * height
image = (b'\x89PNG\r\n\x1a\n' + png_chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0))
         + png_chunk(b'IDAT', zlib.compress(pixels)) + png_chunk(b'IEND', b''))
(output / 'sample.png').write_bytes(image)
print('WAV/PNG test fixtures generated in', output)
