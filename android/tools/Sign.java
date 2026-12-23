import com.android.apksig.*;
import java.io.*;
import java.security.*;
import java.security.cert.X509Certificate;
import java.util.List;

/** Signs an APK (also aligning it), then checks the result. */
public class Sign {
    public static void main(String[] a) throws Exception {
        char[] pass = a[3].toCharArray();
        KeyStore k = KeyStore.getInstance(new File(a[2]), pass);
        ApkSigner.SignerConfig c = new ApkSigner.SignerConfig.Builder("van", (PrivateKey) k.getKey("van", pass),
            List.of((X509Certificate) k.getCertificate("van"))).build();
        new ApkSigner.Builder(List.of(c)).setInputApk(new File(a[0])).setOutputApk(new File(a[1])).setMinSdkVersion(26).build().sign();
        ApkVerifier.Result r = new ApkVerifier.Builder(new File(a[1])).build().verify();
        System.out.println(a[1] + " signature valid: " + r.isVerified() + " " + r.getErrors());
        if (!r.isVerified()) System.exit(1);
    }
}
