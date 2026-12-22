package com.ackmi.the_hinterlands;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.text.InputType;
import android.view.*;
import android.widget.*;
import java.io.*;
import java.util.Arrays;
import java.security.DigestInputStream;
import java.security.DigestOutputStream;
import java.security.MessageDigest;

/** Launcher runs before LibGDX loads any save files or caches preferences. */
public final class BackupActivity extends Activity {
    private static final int SAVE = 710, RESTORE = 711;
    private static final Object LOCK = new Object();
    private boolean busy, restart;
    private Vault vault;
    private TextView status;
    private Button play, save, restore;

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private Button button(LinearLayout layout, String text, final int action) {
        Button b = new Button(this);
        b.setText(text);
        b.setTextColor(0xffffffff);
        b.setBackgroundColor(action == 0 ? 0xff347453 : 0xff354047);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(52), 1);
        lp.setMargins(dp(4), 0, dp(4), 0);
        layout.addView(b, lp);
        b.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                if (busy) return;
                if (action == 0) {
                    startActivity(new Intent().setClassName(BackupActivity.this, "com.ackmi.the_hinterlands.MainActivity"));
                    finish();
                } else choose(action);
            }
        });
        return b;
    }

    protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (!isTaskRoot()) { finish(); return; }
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(0xff182427);
        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setGravity(Gravity.CENTER);
        column.setPadding(dp(24), dp(16), dp(24), dp(16));
        scroll.addView(column);
        TextView title = new TextView(this);
        title.setText(getApplicationInfo().loadLabel(getPackageManager()));
        title.setTextColor(0xffffdf9c);
        title.setTextSize(30);
        column.addView(title);
        status = new TextView(this);
        status.setTextColor(0xffd7e4dd);
        status.setTextSize(16);
        status.setGravity(Gravity.CENTER);
        status.setPadding(0, dp(14), 0, dp(24));
        column.addView(status);
        LinearLayout row = new LinearLayout(this);
        column.addView(row, -1, -2);
        play = button(row, "Play", 0);
        save = button(row, "Back up", SAVE);
        restore = button(row, "Restore", RESTORE);
        setContentView(scroll);
        if (Build.VERSION.SDK_INT < 23) {
            save.setEnabled(false);
            restore.setEnabled(false);
            status.setText("Backups require Android 6 or newer.");
            return;
        }
        vault = new Vault(this);
        work(0, null, null);
    }

    public void onBackPressed() {
        if (busy) return;
        if (restart) play.performClick();
        else super.onBackPressed();
    }

    private void choose(int action) {
        Intent intent = new Intent(action == SAVE ? Intent.ACTION_CREATE_DOCUMENT : Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(action == SAVE ? "application/octet-stream" : "*/*");
        if (action == SAVE) intent.putExtra(Intent.EXTRA_TITLE, "Hinterlands-" + System.currentTimeMillis() + ".hlb");
        try { startActivityForResult(intent, action); }
        catch (ActivityNotFoundException e) { status.setText("No Android document picker available."); }
    }

    private EditText password(LinearLayout form, String hint) {
        EditText text = new EditText(this);
        text.setHint(hint);
        text.setSingleLine();
        text.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        text.setSaveEnabled(false);
        form.addView(text);
        return text;
    }

    protected void onActivityResult(final int action, int result, Intent data) {
        super.onActivityResult(action, result, data);
        if (result != RESULT_OK || data == null || (action != SAVE && action != RESTORE)) return;
        final Uri uri = data.getData();
        if (uri == null || !"content".equals(uri.getScheme())) return;
        LinearLayout form = new LinearLayout(this);
        form.setPadding(dp(20), 0, dp(20), 0);
        form.setOrientation(LinearLayout.VERTICAL);
        final EditText first = password(form, "Backup password");
        final EditText again = action == SAVE ? password(form, "Repeat password") : null;
        ScrollView scroll = new ScrollView(this);
        scroll.addView(form);
        final AlertDialog dialog = new AlertDialog.Builder(this)
            .setTitle(action == SAVE ? "Encrypt backup" : "Replace local data?")
            .setMessage(action == SAVE ? "Use at least 12 characters. Keep this password safe. Anyone with both the file and password can use your account."
                : "Only restore your own file. This replaces this device’s saves, settings and login. Back up first. Online worlds stay on the server.")
            .setView(scroll).setNegativeButton("Cancel", null)
            .setPositiveButton(action == SAVE ? "Back up" : "Replace and restore", null).create();
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.show();
        dialog.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                if (busy) return;
                if (first.length() < 12) { first.setError("Use at least 12 characters"); return; }
                if (again != null && !android.text.TextUtils.equals(first.getText(), again.getText())) {
                    again.setError("Passwords do not match"); return;
                }
                char[] pass = new char[first.length()];
                first.getText().getChars(0, pass.length, pass, 0);
                first.setText("");
                if (again != null) again.setText("");
                dialog.dismiss();
                work(action, uri, pass);
            }
        });
    }

    private void work(final int action, final Uri uri, final char[] pass) {
        busy = true;
        play.setEnabled(false); save.setEnabled(false); restore.setEnabled(false);
        status.setText(action == 0 ? "Checking saves…" : "Please wait. Keep the game open…");
        new Thread(new Runnable() {
            public void run() {
                synchronized (LOCK) {
                    try {
                        vault.recover();
                        if (action == SAVE) {
                            MessageDigest sent = MessageDigest.getInstance("SHA-256");
                            MessageDigest received = MessageDigest.getInstance("SHA-256");
                            OutputStream out = new DigestOutputStream(getContentResolver().openOutputStream(uri, "wt"), sent);
                            int count;
                            try { count = vault.exportTo(out, pass); } finally { out.close(); }
                            InputStream check = new DigestInputStream(getContentResolver().openInputStream(uri), received);
                            try { Archive.read(check, pass, null); } finally { check.close(); }
                            Archive.check(MessageDigest.isEqual(sent.digest(), received.digest()));
                            done("Verified backup: account and " + count + " files. Keep the .hlb file and password safe. Back up again after playing.", true);
                        } else if (action == RESTORE) {
                            InputStream in = getContentResolver().openInputStream(uri);
                            try { vault.restore(in, pass); } finally { in.close(); }
                            done("Restored. Close and reopen the game to load your saves and account.", false);
                        } else done("Back up to Documents before uninstalling.\nRestore your characters, worlds, settings and multiplayer login after reinstalling.", true);
                    } catch (Exception error) {
                        try { vault.recover(); }
                        catch (Exception e) { done("Could not finish save recovery. Free space and reopen the game.", false); return; }
                        done(action == RESTORE ? "Restore failed. Check your password, backup file and storage space."
                            : "Could not verify backup. Check storage and try a new file in Documents. Do not uninstall.", true);
                    } finally { if (pass != null) Arrays.fill(pass, '\0'); }
                }
            }
        }).start();
    }

    private void done(final String message, final boolean ready) {
        runOnUiThread(new Runnable() {
            public void run() {
                if (isFinishing() || isDestroyed()) return;
                busy = false;
                status.setText(message);
                play.setEnabled(ready); save.setEnabled(ready); restore.setEnabled(ready);
                if (!ready) {
                    restart = true;
                    play.setText("Close");
                    play.setEnabled(true);
                    play.setOnClickListener(new View.OnClickListener() {
                        public void onClick(View v) { finish(); android.os.Process.killProcess(android.os.Process.myPid()); }
                    });
                }
            }
        });
    }
}
