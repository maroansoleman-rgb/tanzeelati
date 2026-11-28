plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.majedsoleman.tanzeelati"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.majedsoleman.tanzeelati"
        minSdk = 26
        targetSdk = 35
        // يضبطهما GitHub Actions عند كل بناء ليتمكن التطبيق من مقارنة الإصدارات
        versionCode = (project.findProperty("appVersionCode") as String?)?.toIntOrNull() ?: 1
        versionName = (project.findProperty("appVersionName") as String?) ?: "1.2.0"

        ndk {
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
    }

    packaging {
        jniLibs {
            useLegacyPackaging = true
        }
    }

    // مفتاح توقيع ثابت: بدونه كل بناء على GitHub يُوقَّع بمفتاح مختلف ولا يعمل التحديث فوق النسخة القديمة
    signingConfigs {
        create("shared") {
            storeFile = file("tanzeelati.keystore")
            storeType = "pkcs12"
            storePassword = "tanzeelati"
            keyAlias = "tanzeelati"
            keyPassword = "tanzeelati"
        }
    }

    buildTypes {
        debug {
            signingConfig = signingConfigs.getByName("shared")
        }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("shared")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        viewBinding = true
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.constraintlayout:constraintlayout:2.1.4")
    implementation("androidx.recyclerview:recyclerview:1.3.2")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    // استخراج روابط الفيديو من المنصات (yt-dlp) + ffmpeg لتحويل MP3
    implementation("io.github.junkfood02.youtubedl-android:library:0.17.2")
    implementation("io.github.junkfood02.youtubedl-android:ffmpeg:0.17.2")
}
