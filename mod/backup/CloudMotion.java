package com.ackmi.the_hinterlands;

/** Presentation only. Network coordinates remain authoritative for hit tests. */
public final class CloudMotion {
    private long start;
    private float fromX, fromY, toX, toY;
    private static final float WORLD = 704 * 32;

    public void receive(float x, float y, float nextX, float nextY) {
        update(x, y, nextX, nextY, System.nanoTime());
    }

    public void update(float x, float y, float nextX, float nextY, long now) {
        if (start != 0) {
            x = sample(true, now);
            y = sample(false, now);
        }
        float dx = nextX - x;
        if (dx > WORLD / 2) dx -= WORLD;
        if (dx < -WORLD / 2) dx += WORLD;
        // Snap large corrections and hits rather than dragging the sprite
        // a whole body length behind its collision box.
        boolean snap = Math.abs(dx) > 32 || Math.abs(nextY - y) > 64;
        fromX = snap ? nextX : nextX - dx;
        fromY = snap ? nextY : y;
        toX = nextX;
        toY = nextY;
        start = now;
    }

    public float sample(boolean horizontal, long now) {
        float t = Math.min(1f, Math.max(0f, (now - start) / 100000000f));
        if (!horizontal) return fromY + (toY - fromY) * t;
        float x = fromX + (toX - fromX) * t;
        return x < 0 ? x + WORLD : x >= WORLD ? x - WORLD : x;
    }
}
