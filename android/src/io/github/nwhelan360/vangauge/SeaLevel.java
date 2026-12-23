package io.github.nwhelan360.vangauge;

/**
 * Turns GPS height (above a smooth model of the Earth) into height above sea level. They differ
 * by up to about 100 m. The GPS chip reports the local difference in its NMEA "GGA" sentences.
 */
class SeaLevel {
    private Double gap;
    private int waited;
    private boolean raw;

    void nmea(String s) {
        if (s == null || s.length() < 6 || !s.startsWith("GGA", 3)) return;
        String[] f = s.split(",", -1);
        if (f.length < 13 || f[6].isEmpty() || f[6].equals("0") || f[11].isEmpty()) return;
        try { gap = Double.valueOf(f[11]); } catch (NumberFormatException ignored) { }
    }

    /** Null while waiting. After 15 fixes with no correction it settles on raw height, so the reading never jumps mid-trip. */
    Double altitude(double height, Double msl) {
        if (raw) return height;
        if (msl != null) { gap = height - msl; return msl; }
        if (gap != null) return height - gap;
        if (++waited < 15) return null;
        raw = true;
        return height;
    }
}
