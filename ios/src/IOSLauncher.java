package port;

import com.badlogic.gdx.backends.iosrobovm.IOSApplication;
import com.badlogic.gdx.backends.iosrobovm.IOSApplicationConfiguration;
import org.robovm.apple.foundation.NSAutoreleasePool;
import org.robovm.apple.uikit.UIApplication;
import org.robovm.apple.uikit.UIAlertView;

public final class IOSLauncher extends IOSApplication.Delegate {
    public static void main(String[] args) {
        NSAutoreleasePool pool = new NSAutoreleasePool();
        UIApplication.main(args, null, IOSLauncher.class);
        pool.close();
    }

    @Override protected IOSApplication createApplication() {
        IOSApplicationConfiguration config = new IOSApplicationConfiguration();
        config.orientationPortrait = false;
        config.orientationLandscape = true;
        config.useAccelerometer = false;
        config.useCompass = false;
        config.displayScaleSmallScreenIfRetina = 2f;
        config.displayScaleLargeScreenIfRetina = 2f;
        Platform platform = new Platform() {
            @Override public void ShowAlert(String title, String message) {
                new UIAlertView(title, message, null, "OK").show();
            }
        };
        return new IOSApplication(Platform.start(new KeychainIdentity(), platform), config);
    }
}
