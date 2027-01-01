import os
import sys
import struct


def read_psd_sections(data):
    if len(data) < 30 or data[:4] != b"8BPS":
        raise ValueError("Invalid PSD file: missing 8BPS signature")

    version = struct.unpack_from(">H", data, 4)[0]
    if version not in (1, 2):
        raise ValueError("Unsupported PSD/PSB version")

    # PSD and PSB both begin with the 26-byte file header.
    p = 26
    if p + 4 > len(data):
        raise ValueError("PSD header is truncated")

    color_len = struct.unpack_from(">I", data, p)[0]
    p += 4
    if color_len > len(data) - p:
        raise ValueError("PSD color-mode section is truncated")
    p += color_len

    if p + 4 > len(data):
        raise ValueError("PSD image-resources length is missing")

    resources_len = struct.unpack_from(">I", data, p)[0]
    p += 4
    end = p + resources_len
    if end > len(data):
        raise ValueError("PSD image-resources section is truncated")

    return p, end


def embedded_jpeg(src):
    with open(src, "rb") as f:
        data = f.read()

    p, end = read_psd_sections(data)

    while p + 12 <= end:
        signature = data[p:p + 4]
        if signature not in (b"8BIM", b"8B64"):
            break

        resource_id = struct.unpack_from(">H", data, p + 4)[0]
        q = p + 6

        if q >= end:
            break

        name_len = data[q]
        q += 1 + name_len
        if (1 + name_len) & 1:
            q += 1

        if q + 4 > end:
            break

        resource_len = struct.unpack_from(">I", data, q)[0]
        q += 4
        resource_end = q + resource_len
        next_resource = resource_end + (resource_len & 1)

        if resource_end > end:
            break

        # 1033 = Photoshop 4 thumbnail; 1036 = Photoshop thumbnail.
        if resource_id in (1033, 1036) and resource_len >= 28:
            fmt, width, height = struct.unpack_from(">III", data, q)

            # Thumbnail resource header:
            # format, width, height, widthBytes, totalSize,
            # compressedSize, bitsPerPixel, planes, then data.
            compressed_size = struct.unpack_from(">I", data, q + 20)[0]
            jpg_start = q + 28
            jpg_end = jpg_start + compressed_size

            # Format 1 is JPEG. Format 2 is raw RGB, not JPEG.
            if (
                fmt == 1
                and width > 0
                and height > 0
                and compressed_size > 4
                and jpg_end <= resource_end
            ):
                jpg = data[jpg_start:jpg_end]
                if jpg.startswith(b"\xff\xd8") and jpg.endswith(b"\xff\xd9"):
                    return jpg

        p = next_resource

    raise ValueError("No valid embedded JPEG thumbnail in this PSD")


def save_embedded(src, dst):
    jpg = embedded_jpeg(src)
    with open(dst, "wb") as f:
        f.write(jpg)


def normalize_image(im, size):
    from PIL import Image

    im.thumbnail((size, size), Image.Resampling.LANCZOS)

    if im.mode == "RGB":
        return im
    if im.mode == "L":
        return im.convert("RGB")

    rgba = im.convert("RGBA")
    background = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
    background.alpha_composite(rgba)
    return background.convert("RGB")


def save_with_psd_tools(src, dst, size):
    from psd_tools import PSDImage

    psd = PSDImage.open(src)
    im = psd.composite()
    if im is None:
        raise ValueError("psd-tools could not composite this PSD")
    im = normalize_image(im, size)
    im.save(dst, "JPEG", quality=88, optimize=True)


def save_with_photoshop_com(src, dst, size):
    import pythoncom
    import win32com.client

    pythoncom.CoInitialize()
    ps = None
    doc = None
    dup = None
    old_dialogs = None

    try:
        ps = win32com.client.Dispatch("Photoshop.Application")
        old_dialogs = ps.DisplayDialogs
        ps.DisplayDialogs = 3

        doc = ps.Open(os.path.abspath(src))
        dup = doc.Duplicate("__FlashClipperThumb__", True)

        width = float(dup.Width)
        height = float(dup.Height)
        if width <= 0 or height <= 0:
            raise ValueError("Photoshop returned invalid document dimensions")

        scale = min(float(size) / width, float(size) / height)
        if scale < 1:
            dup.ResizeImage(width * scale, height * scale)

        options = win32com.client.Dispatch("Photoshop.JPEGSaveOptions")
        options.Quality = 8
        dup.SaveAs(os.path.abspath(dst), options, True)

    finally:
        try:
            if dup is not None:
                dup.Close(2)  # Do not save changes.
        except Exception:
            pass
        try:
            if doc is not None:
                doc.Close(2)
        except Exception:
            pass
        try:
            if ps is not None and old_dialogs is not None:
                ps.DisplayDialogs = old_dialogs
        except Exception:
            pass
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass


def save_with_pillow(src, dst, size):
    # Pillow PSD support varies by PSD version and layer features.
    from PIL import Image

    with Image.open(src) as source:
        try:
            source.seek(0)
        except Exception:
            pass
        im = normalize_image(source.copy(), size)
        im.save(dst, "JPEG", quality=88, optimize=True)


def valid_jpeg(path):
    try:
        if not os.path.isfile(path) or os.path.getsize(path) < 100:
            return False
        with open(path, "rb") as f:
            if f.read(2) != b"\xff\xd8":
                return False
            f.seek(-2, os.SEEK_END)
            return f.read(2) == b"\xff\xd9"
    except Exception:
        return False


def main():
    if len(sys.argv) < 4:
        print("Usage: python_psd_thumbnail.py input.psd output.jpg size", file=sys.stderr)
        return 2

    src = os.path.abspath(sys.argv[1])
    dst = os.path.abspath(sys.argv[2])

    try:
        size = max(32, min(int(sys.argv[3]), 4096))
    except (TypeError, ValueError):
        print("Invalid thumbnail size", file=sys.stderr)
        return 2

    if not os.path.isfile(src):
        print("PSD file not found: " + src, file=sys.stderr)
        return 2

    os.makedirs(os.path.dirname(dst) or os.getcwd(), exist_ok=True)

    # Prefer the embedded preview (fast and no Photoshop required), then
    # psd-tools, Photoshop automation, and finally Pillow.
    methods = (
        ("Embedded JPEG", save_embedded),
        ("psd-tools composite", save_with_psd_tools),
        ("Photoshop COM", save_with_photoshop_com),
        ("Pillow", save_with_pillow),
    )

    errors = []
    for name, method in methods:
        temp_path = dst + ".tmp.jpg"
        try:
            if os.path.exists(temp_path):
                os.remove(temp_path)
            method(src, temp_path) if name == "Embedded JPEG" else method(src, temp_path, size)

            if not valid_jpeg(temp_path):
                raise ValueError("Method did not produce a valid JPEG")

            os.replace(temp_path, dst)
            print("OK: " + name)
            return 0

        except Exception as exc:
            errors.append(name + ": " + type(exc).__name__ + ": " + str(exc))
            try:
                if os.path.exists(temp_path):
                    os.remove(temp_path)
            except OSError:
                pass

    print("PSD THUMBNAIL FAILED", file=sys.stderr)
    for error in errors:
        print(error, file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
