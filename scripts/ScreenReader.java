package paperwren.ci;

import android.os.SystemClock;
import com.android.uiautomator.testrunner.UiAutomatorTestCase;
import java.io.File;
import java.io.IOException;

/**
 * WebView 91 can return just its title on the first accessibility query.
 * Keep the same UI Automator connection while the shell walks the app.
 * This class runs in the emulator's test runner, never in the APK.
 */
public final class ScreenReader extends UiAutomatorTestCase {
    public void testObserve() throws IOException {
        File dir = new File("/data/local/tmp");
        File stop = new File(dir, "pw-ui.stop");
        File request = new File(dir, "pw-ui.request");
        File xml = new File(dir, "pw-ui.xml");
        new File(dir, "pw-ui.ready").createNewFile();
        while (!stop.exists()) {
            if (!request.exists()) {
                SystemClock.sleep(100);
                continue;
            }
            // Reset the accessibility cache without dropping the session.
            // This spelling is part of the platform UI Automator API.
            getUiDevice().setCompressedLayoutHeirarchy(false);
            if (xml.exists() && !xml.delete()) throw new IOException("Old screen still present");
            try {
                getUiDevice().dumpWindowHierarchy(xml.getName());
            } catch (NullPointerException staleTree) {
                // Android 12's AccessibilityNodeInfoDumper.childNafCheck can lose a
                // child during a window switch. Never return a partial screen.
                // The shell retries with a fresh tree within its existing deadline.
                if (xml.exists() && !xml.delete()) throw new IOException("Partial screen still present", staleTree);
                System.err.println("Window changed during accessibility capture");
            }
            // No root means no XML. Acknowledge only after the writer returns.
            if (!request.delete()) throw new IOException("Cannot acknowledge screen request");
        }
    }
}
