package port;

import com.ackmi.the_hinterlands.entities.mobs.LiveStock;

/** Test vectors run once on the extracted JVM jar and once in the compiled page.
 * Compare the actual returned float bits rather than rounded decimal values. */
public final class Parity {
    public static String sample() {
        StringBuilder out = new StringBuilder("HinterLands: physics");
        for (int kind = -128; kind <= -126; kind++) {
            for (int side : new int[] {-1, 1}) {
                for (boolean grounded : new boolean[] {false, true}) {
                    LiveStock mob = new LiveStock(1f, 2f, (byte)1, (byte)2, (byte)kind);
                    mob.collision_B = grounded;
                    mob.Damage(13, (byte)side, 0, 0);
                    out.append(' ').append(Float.floatToIntBits(mob.width)).append(':')
                        .append(Float.floatToIntBits(mob.height)).append(':').append(mob.health)
                        .append(':').append(Float.floatToIntBits(mob.vel.x))
                        .append(':').append(Float.floatToIntBits(mob.vel.y)).append(':').append(mob.state);
                }
            }
        }
        return out.toString();
    }
    public static void main(String[] args) { System.out.println(sample()); }
}
